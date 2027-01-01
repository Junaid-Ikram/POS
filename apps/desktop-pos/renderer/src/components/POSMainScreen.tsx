import React, { useState, useEffect, useRef } from 'react';
import {
  LayoutGrid,
  ShoppingBag,
  Users,
  History,
  CheckSquare,
  HelpCircle,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  Plus,
  Minus,
  Trash2,
  Tag,
  PauseCircle,
  XCircle,
  CreditCard,
  ChevronLeft,
  ChevronRight,
  Headphones,
  Laptop,
  Smartphone,
  Watch,
  Cable,
  Wrench,
  Mouse,
  Package,
  Layers,
  Sparkles,
  ShieldCheck,
  Printer,
  Utensils,
  AlertTriangle,
  Scale,
  User,
  X,
  Delete,
  Scan
} from 'lucide-react';
import { BillmateLogo } from './BillmateLogo.tsx';
import { POSBridge } from '../api/pos-bridge.ts';
import { useBarcodeScannerGun } from '../hooks/useBarcodeScannerGun.ts';
import { BarcodeParser } from '../../../../../packages/domain/src/barcode.ts';
import { CartEngine, type CartLineItem } from '../../../../../packages/domain/src/cart.ts';
import { Money } from '../../../../../packages/domain/src/money.ts';
import { DiscountType, PaymentMethod } from '../../../../../packages/shared-types/src/index.ts';
import { ShiftDrawerModal } from './ShiftDrawerModal.tsx';
import { PaymentModal } from './PaymentModal.tsx';
import { ReceiptModal } from './ReceiptModal.tsx';
import { CustomerModal } from './CustomerModal.tsx';
import { StoreManagementModal } from './store-management/StoreManagementModal.tsx';
import { RestaurantFloorView } from './restaurant/RestaurantFloorView.tsx';
import { BoutiqueVariantModal } from './BoutiqueVariantModal.tsx';
import { PharmacyVariantModal } from './PharmacyVariantModal.tsx';
import { EntitlementService } from '../services/entitlement.ts';
import { ThemeSwitcher } from './ThemeSwitcher.tsx';
import { LeaseStatusHeaderBadge } from './LeaseStatusHeaderBadge.tsx';
import { SupportAndDiagnosticsPanel } from './SupportAndDiagnosticsPanel.tsx';
import { ExpiryNotificationsBell } from './ExpiryNotificationsBell.tsx';

interface POSMainScreenProps {
  user: any;
  shift: any;
  licensePayload: any;
  onLogout: () => void;
  onShiftClosed: (closedShift: any) => void;
  onBackToAdminHub?: () => void;
}

export const POSMainScreen: React.FC<POSMainScreenProps> = ({
  user,
  shift,
  licensePayload,
  onLogout,
  onShiftClosed,
  onBackToAdminHub
}) => {
  const isRestaurantLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'restaurant');
  const isCustomerCreditLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'customer_credit');
  const isBoutiqueLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'boutique');
  const isPharmacyLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'pharmacy');
  const isGroceryLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'grocery');
  const isFbrLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'fbr_integration');
  const isGeneralRetailLicensed = !isRestaurantLicensed && !isBoutiqueLicensed && !isPharmacyLicensed && !isGroceryLicensed;
  const licFeatures: string[] = Array.isArray(licensePayload?.features) ? licensePayload.features : [];
  const hasDualPriceTiers = licFeatures.includes('pricing:dual_tiers') || isGeneralRetailLicensed;
  const hasSerialTracking = licFeatures.includes('retail:serial_tracking') || isGeneralRetailLicensed;
  const hasWarrantyCards = licFeatures.includes('pos:warranty_cards') || isGeneralRetailLicensed;

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [activeNavTab, setActiveNavTab] = useState<'REGISTER' | 'TABLES' | 'ORDERS' | 'HISTORY' | 'TASKS' | 'SUPPORT'>('REGISTER');

  const [cartItems, setCartItems] = useState<any[]>([]);
  const [transactionDiscountType, setTransactionDiscountType] = useState<DiscountType | undefined>(undefined);
  const [transactionDiscountValue, setTransactionDiscountValue] = useState<number | undefined>(undefined);
  const [selectedCustomer, setSelectedCustomer] = useState<any | null>(null);
  const [priceTier, setPriceTier] = useState<'RETAIL' | 'WHOLESALE'>('RETAIL');
  const [orderMode, setOrderMode] = useState<'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'>(
    isRestaurantLicensed ? 'TAKEAWAY' : 'DINE_IN'
  );
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [rxReference, setRxReference] = useState('');
  const [activeBillingTableId, setActiveBillingTableId] = useState<string | null>(null);
  const [activeBillingTableMeta, setActiveBillingTableMeta] = useState<{
    tableId: string;
    tableNumber: string;
    waiterId?: string;
    waiterName?: string;
    kotOrderId?: string;
    kotNumber?: string;
  } | null>(null);
  const [billingTablesQueue, setBillingTablesQueue] = useState<any[]>([]);
  const [storeSettings, setStoreSettings] = useState<any>(null);
  const [excludedChargeIds, setExcludedChargeIds] = useState<string[]>([]);
  const [meshPeers, setMeshPeers] = useState<any[]>([]);

  // Search & Catalog
  const [searchQuery, setSearchQuery] = useState('');
  const [catalogProducts, setCatalogProducts] = useState<any[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>('ALL');

  // Modals
  const [showDrawerModal, setShowDrawerModal] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [showStoreMgmtModal, setShowStoreMgmtModal] = useState(false);
  const [storeMgmtInitialTab, setStoreMgmtInitialTab] = useState<'SALES' | 'PRODUCTS' | 'BOUTIQUE'>('SALES');
  const canApplyDiscount = EntitlementService.hasPermission(user, 'pos:apply_discount');
  const canAccessFloorTables =
    isRestaurantLicensed &&
    (user?.role === 'CASHIER' ||
      user?.role === 'ADMIN' ||
      user?.role === 'MANAGER' ||
      EntitlementService.hasPermission(user, 'restaurant:floor_tables') ||
      EntitlementService.hasPermission(user, 'restaurant:take_orders'));
  const canManageShiftDrawer = EntitlementService.hasPermission(user, 'shift:open_close') || EntitlementService.hasPermission(user, 'shift:cash_in_out');
  const [selectedProductForVariants, setSelectedProductForVariants] = useState<any | null>(null);
  const [weightPickerDialog, setWeightPickerDialog] = useState<{
    product: any;
    mode: 'WEIGHT_KG' | 'WEIGHT_G' | 'AMOUNT_PKR';
    inputValue: string;
    resolve: (weightKg: number | null) => void;
  } | null>(null);
  const [completedSale, setCompletedSale] = useState<any | null>(null);
  const [completedChangeDue, setCompletedChangeDue] = useState<number>(0);
  const [isProcessingSale, setIsProcessingSale] = useState(false);
  const [posNotice, setPosNotice] = useState<{ type: 'error' | 'info' | 'success'; text: string } | null>(null);
  const [posDialog, setPosDialog] = useState<{
    mode: 'prompt' | 'confirm';
    title: string;
    message: string;
    inputType?: string;
    value: string;
    resolve: (result: any) => void;
  } | null>(null);

  const notifyPos = (type: 'error' | 'info' | 'success', text: string) => {
    setPosNotice({ type, text });
    setTimeout(() => {
      setPosNotice((curr) => (curr?.text === text ? null : curr));
    }, 4000);
  };

  const requestInput = (title: string, message: string, defaultValue: string = '', inputType: string = 'text'): Promise<string | null> => {
    return new Promise((resolve) => {
      setPosDialog({ mode: 'prompt', title, message, inputType, value: defaultValue, resolve });
    });
  };

  const requestConfirm = (title: string, message: string): Promise<boolean> => {
    return new Promise((resolve) => {
      setPosDialog({ mode: 'confirm', title, message, value: '', resolve });
    });
  };

  const requestCustomWeightForProduct = (product: any): Promise<number | null> => {
    return new Promise((resolve) => {
      setWeightPickerDialog({
        product,
        mode: 'WEIGHT_KG',
        inputValue: '1',
        resolve
      });
    });
  };

  // Keypad Buffer
  const [keypadBuffer, setKeypadBuffer] = useState<string>('');

  // Held Carts
  const [heldCarts, setHeldCarts] = useState<{ id: string; label: string; items: any[]; totalCents: number; createdAt: string }[]>([]);

  const barcodeInputRef = useRef<HTMLInputElement>(null);

  // Load Catalog, Held Carts & Store Settings and Subscribe to Real-Time Sync Updates
  const loadHeldCarts = async () => {
    try {
      const parked = await POSBridge.parkedSales.list(shift?.storeId);
      setHeldCarts(
        (parked || []).map((p: any) => ({
          id: p.id,
          label: p.label,
          items: p.items || [],
          customer: p.customer || null,
          totalCents: (p.items || []).reduce((s: number, it: any) => s + Math.round((it.quantity || 1) * (it.unitPriceCents || 0)), 0),
          createdAt: p.timestamp ? new Date(p.timestamp).toLocaleTimeString() : ''
        }))
      );
    } catch { /* ignore */ }
  };

  const loadBillingTablesQueue = async () => {
    if (!isRestaurantLicensed) return;
    try {
      const tbls = await POSBridge.restaurant.getTables();
      setBillingTablesQueue((tbls || []).filter((t: any) => t.status === 'BILLING'));
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    const loadCatalog = () => {
      POSBridge.products.search('', 500, shift?.storeId).then((prods) => setCatalogProducts(prods || [])).catch(() => {});
      POSBridge.settings.get(shift?.storeId).then((st) => setStoreSettings(st)).catch(() => {});
      POSBridge.sync.getPeers().then((peers) => setMeshPeers(peers || [])).catch(() => {});
      loadHeldCarts();
      loadBillingTablesQueue();
    };
    loadCatalog();

    const billingPoll = isRestaurantLicensed ? setInterval(loadBillingTablesQueue, 4000) : null;

    window.addEventListener('billmate:products-updated', loadCatalog);
    window.addEventListener('billmate:settings-updated', loadCatalog);
    window.addEventListener('billmate:sync-replicated', loadCatalog);
    window.addEventListener('storage', loadCatalog);
    return () => {
      if (billingPoll) clearInterval(billingPoll);
      window.removeEventListener('billmate:products-updated', loadCatalog);
      window.removeEventListener('billmate:settings-updated', loadCatalog);
      window.removeEventListener('billmate:sync-replicated', loadCatalog);
      window.removeEventListener('storage', loadCatalog);
    };
  }, [shift?.storeId, isRestaurantLicensed]);

  // Live In-Store LAN Mesh Synchronization Status
  const [syncStatus, setSyncStatus] = useState<any>({
    pendingOutboxCount: 0,
    activePeersCount: 0,
    isMeshConnected: false
  });

  useEffect(() => {
    const fetchSync = () => {
      POSBridge.sync.getStatus().then((st) => setSyncStatus(st)).catch(() => {});
    };
    fetchSync();
    const interval = setInterval(fetchSync, 2000);

    // Reactive Real-Time In-Store Replication Listener (Zero cashier interaction)
    const win = window as any;
    let cleanupReplication: (() => void) | undefined;
    if (win.billmateAPI?.sync?.onReplicated) {
      cleanupReplication = win.billmateAPI.sync.onReplicated(() => {
        POSBridge.products.search('', 500, shift?.storeId).then((p) => setCatalogProducts(p)).catch(() => {});
        POSBridge.settings.get(shift?.storeId).then((st) => setStoreSettings(st)).catch(() => {});
        fetchSync();
      });
    }

    return () => {
      clearInterval(interval);
      cleanupReplication?.();
    };
  }, []);

  // Rolling 14-Day Offline Grace Lease Status (TSK-HARD-006)
  const [leaseStatus, setLeaseStatus] = useState<any | null>(null);
  const [isRefreshingLease, setIsRefreshingLease] = useState(false);

  const fetchLease = async () => {
    const win = window as any;
    if (win.billmateLicensing?.getLeaseStatus) {
      try {
        const summary = await win.billmateLicensing.getLeaseStatus();
        setLeaseStatus(summary);
      } catch {}
    }
  };

  useEffect(() => {
    fetchLease();
    const leaseInterval = setInterval(fetchLease, 60000); // Check every minute
    return () => clearInterval(leaseInterval);
  }, []);

  const handleRefreshLease = async () => {
    setIsRefreshingLease(true);
    try {
      const win = window as any;
      if (win.billmateLicensing?.renewLeaseNow) {
        const res = await win.billmateLicensing.renewLeaseNow();
        if (res.leaseSummary) {
          setLeaseStatus(res.leaseSummary);
        }
      }
    } catch {}
    finally {
      setIsRefreshingLease(false);
    }
  };

  // Resolve effective tax rate strictly from product override or configured store default tax (never hardcoded)
  const resolveEffectiveLineTaxRate = (prod: any, settings: any) => {
    if (prod?.taxRateId) {
      const bps = Number(prod.taxRateBasisPoints || 0);
      return {
        rateBasisPoints: bps,
        taxType: prod.taxType || (bps > 0 ? 'TAX_EXCLUSIVE' : 'EXEMPT')
      };
    }
    if (settings?.defaultTaxRateId && Number(settings?.defaultTaxRateBasisPoints || 0) > 0) {
      return {
        rateBasisPoints: Number(settings.defaultTaxRateBasisPoints),
        taxType: settings.defaultTaxType || 'TAX_EXCLUSIVE'
      };
    }
    return { rateBasisPoints: 0, taxType: 'EXEMPT' };
  };

  // Keep cart items without explicit product-level tax override synced when store default tax changes
  useEffect(() => {
    if (!storeSettings) return;
    setCartItems((prev) =>
      prev.map((it) => {
        if (it.productTaxRateId) return it;
        return {
          ...it,
          taxRate: resolveEffectiveLineTaxRate({}, storeSettings)
        };
      })
    );
  }, [storeSettings?.defaultTaxRateId, storeSettings?.defaultTaxRateBasisPoints, storeSettings?.defaultTaxType]);

  // Compute Cart State via Domain Engine (100% synchronized with SaleRepository)
  const activeOrderMode = isRestaurantLicensed ? orderMode : 'WALK_IN';
  const configuredPosCharges = Array.isArray(storeSettings?.posCharges) ? storeSettings.posCharges : [];
  const applicablePosCharges = configuredPosCharges.filter((c: any) => {
    if (!c.enabled) return false;
    if (
      Array.isArray(c.orderModes) &&
      c.orderModes.length > 0 &&
      !c.orderModes.includes('ALL') &&
      !c.orderModes.includes(activeOrderMode)
    ) {
      return false;
    }
    return true;
  });
  const effectivePosCharges = applicablePosCharges.filter((c: any) => !excludedChargeIds.includes(c.id));

  const cartCalculation = CartEngine.calculateCart(
    cartItems,
    transactionDiscountType,
    transactionDiscountValue,
    Boolean(storeSettings?.roundToNearestRupee),
    effectivePosCharges,
    activeOrderMode
  );

  // Add Variant directly from Matrix Modal, Pharmacy Variant Modal, or Barcode Scanner
  const handleAddVariantToCart = (product: any, variant: any, quantity: number = 1) => {
    const nowLocal = new Date();
    const todayYmd = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
    const cleanExp = variant?.expiryDate ? String(variant.expiryDate).slice(0, 10) : '';
    if (variant?.isRecalled || variant?.expiryStatus === 'EXPIRED' || (cleanExp && cleanExp <= todayYmd)) {
      notifyPos(
        'error',
        `Blocked: "${product.name} (${variant.variantName})" is EXPIRED or RECALLED (${cleanExp || 'expired'}) and cannot be dispensed.`
      );
      return;
    }

    let nearExpiryPct = 0;
    if (cleanExp && Number(product.nearExpiryDiscountPct || 0) > 0) {
      const daysLeft =
        typeof variant.daysUntilExpiry === 'number'
          ? variant.daysUntilExpiry
          : Math.ceil((new Date(cleanExp).getTime() - Date.now()) / 86400000);
      if (daysLeft > 0 && daysLeft <= 90) {
        nearExpiryPct = Number(product.nearExpiryDiscountPct);
      }
    }

    const targetProdId = product.id || product.productId;
    const existingCartLine = cartItems.find(
      (item) => item.productId === targetProdId && item.variantId === variant.id
    );
    const projectedQty = Number(((existingCartLine?.quantity || 0) + quantity).toFixed(3));
    const availableStock = Number(variant.currentStock ?? 0);
    if (Boolean(storeSettings?.preventLocalOversell) && projectedQty > availableStock) {
      notifyPos(
        'error',
        `Out of Stock: "${product.name} (${variant.variantName})" has ${availableStock} available (requested ${projectedQty}).`
      );
      return;
    }

    const baseVariantPrice = variant.sellingPriceCents ?? product.sellingPriceCents;

    setCartItems((prev) => {
      const existingIdx = prev.findIndex(
        (item) => item.productId === targetProdId && item.variantId === variant.id
      );
      if (existingIdx >= 0) {
        const updated = [...prev];
        updated[existingIdx] = applyLinePricingRules({
          ...updated[existingIdx],
          quantity: updated[existingIdx].quantity + quantity
        });
        return updated;
      }

      const newLine = applyLinePricingRules({
        id: `line_var_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        productId: targetProdId,
        variantId: variant.id,
        batchId: variant.batchId,
        batchNumber: variant.batchNumber,
        expiryDate: variant.expiryDate,
        variantName: variant.variantName,
        size: variant.size,
        color: variant.color,
        dosageForm: variant.dosageForm,
        strength: variant.strength,
        fabric: product.fabric,
        unit: variant.unit || product.unit || 'PIECE',
        name: `${product.name} (${variant.variantName})`,
        sku: variant.sku || product.sku,
        barcode: variant.barcode || product.barcode,
        quantity,
        unitCostCents: variant.costPriceCents ?? product.costPriceCents ?? 0,
        retailPriceCents: baseVariantPrice,
        wholesalePriceCents: product.wholesalePriceCents || 0,
        unitPriceCents: baseVariantPrice,
        minPriceCents: product.minPriceCents,
        nearExpiryDiscountAppliedPct: nearExpiryPct,
        requiresPrescription: Boolean(product.requiresPrescription),
        isControlledMedicine: Boolean(product.isControlledMedicine),
        productTaxRateId: product.taxRateId || undefined,
        taxRate: resolveEffectiveLineTaxRate(product, storeSettings)
      });
      return [...prev, newLine];
    });
    setSearchQuery('');
    if (barcodeInputRef.current) barcodeInputRef.current.focus();
  };

  // Helper: Apply Grocery Bundle Promo ("3:400") or Bulk Tier ("12:130") or Retail/Wholesale Tier
  const applyLinePricingRules = (line: any): any => {
    const baseRetail = line.retailPriceCents ?? line.unitPriceCents;
    const wholesale = line.wholesalePriceCents || 0;
    let unitPrice = priceTier === 'WHOLESALE' && wholesale > 0 ? wholesale : baseRetail;
    let discountType = line.manualDiscountType;
    let discountValue = line.manualDiscountValue;

    // Bulk Tiered Pricing: format "minQty:unitPricePKR" (e.g. "12:130")
    if (line.bulkTier && typeof line.bulkTier === 'string' && line.bulkTier.includes(':')) {
      const [minQStr, tierPriceStr] = line.bulkTier.split(':');
      const minQ = Number(minQStr);
      const tierRupees = Number(tierPriceStr);
      if (minQ > 0 && tierRupees > 0 && line.quantity >= minQ) {
        unitPrice = Money.toCents(tierRupees);
      }
    }

    // Multi-buy Bundle Promo: format "bundleQty:bundleTotalPKR" (e.g. "3:400")
    if (!discountType && line.bundlePromo && typeof line.bundlePromo === 'string' && line.bundlePromo.includes(':')) {
      const [bQtyStr, bTotalStr] = line.bundlePromo.split(':');
      const bQty = Number(bQtyStr);
      const bTotalCents = Money.toCents(Number(bTotalStr));
      if (bQty > 0 && bTotalCents > 0 && line.quantity >= bQty) {
        const bundlesCount = Math.floor(line.quantity / bQty);
        const normalBundleCost = bundlesCount * bQty * unitPrice;
        const promoSavings = Math.max(0, normalBundleCost - bundlesCount * bTotalCents);
        if (promoSavings > 0) {
          discountType = DiscountType.FIXED_AMOUNT;
          discountValue = promoSavings;
        }
      }
    }

    // Pharmacy Near-Expiry Auto Discount (%)
    if (!discountType && line.nearExpiryDiscountAppliedPct && line.nearExpiryDiscountAppliedPct > 0) {
      discountType = DiscountType.PERCENTAGE;
      discountValue = line.nearExpiryDiscountAppliedPct;
    }

    return {
      ...line,
      retailPriceCents: baseRetail,
      unitPriceCents: unitPrice,
      discountType,
      discountValue
    };
  };

  useEffect(() => {
    setCartItems((prev) => prev.map((it) => applyLinePricingRules(it)));
  }, [priceTier]);

  // Add Product to Cart
  const handleAddToCart = async (
    product: any,
    overrideQty?: number,
    overrideUnitPriceCents?: number
  ): Promise<boolean> => {
    // 1. Boutique Matrix check
    if (product.variants && product.variants.length > 0 && !product.variantId) {
      setSelectedProductForVariants(product);
      return true;
    }

    // 2. Universal Product Expiry & Recall Guard + Near-Expiry Auto-Discount (works for Pharmacy, Grocery, Restaurant & Retail)
    let nearExpiryPct = 0;
    let resolvedScannedBatchId: string | undefined = product.batchId;
    if ((product.hasBatches || Array.isArray(product.batches)) && Array.isArray(product.batches) && product.batches.length > 0) {
      const nowLocal = new Date();
      const todayYmd = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
      const sellableBatches = product.batches.filter(
        (b: any) => (b.remainingQty ?? b.quantity ?? 0) > 0 && !b.isRecalled && (!b.expiryDate || String(b.expiryDate).slice(0, 10) > todayYmd)
      );
      if (sellableBatches.length === 0) {
        notifyPos('error', `Blocked: "${product.name}" is EXPIRED or RECALLED (${product.batches[0]?.expiryDate || 'expired'}) and cannot be sold.`);
        return false;
      }
      const earliest = sellableBatches[0];
      if (!resolvedScannedBatchId && earliest?.id) {
        resolvedScannedBatchId = earliest.id;
      }
      if (earliest?.expiryDate && product.nearExpiryDiscountPct > 0) {
        const daysLeft = Math.ceil((new Date(earliest.expiryDate).getTime() - Date.now()) / 86400000);
        if (daysLeft > 0 && daysLeft <= 90) {
          nearExpiryPct = Number(product.nearExpiryDiscountPct);
        }
      }
    }

    // 3. Grocery Electronic Weighing Scale & Portion Picker (ONLY for Custom Weight / Loose items; fixed 1 kg & 500 g items add 1 pack directly)
    let finalQty = overrideQty;
    if (finalQty === undefined && Boolean(product.isWeighingScale)) {
      try {
        const reading = await POSBridge.hardware.getScaleWeight();
        if (reading && reading.weightKg > 0) {
          finalQty = Number(reading.weightKg.toFixed(3));
        } else {
          const pickedKg = await requestCustomWeightForProduct(product);
          if (pickedKg === null || !Number.isFinite(pickedKg) || pickedKg <= 0) return false;
          finalQty = Number(pickedKg.toFixed(3));
        }
      } catch {
        finalQty = 1;
      }
    }

    const effectiveAddQty = finalQty !== undefined ? finalQty : 1;
    const matchVariantId = product.variantId || null;
    const existingCartLine = cartItems.find(
      (item) => item.productId === product.id && (item.variantId || null) === matchVariantId && !product.serialTrackingEnabled
    );
    const projectedQty = Number(((existingCartLine?.quantity || 0) + effectiveAddQty).toFixed(3));
    const availableStock = Number(product.currentStock ?? 0);

    if (Boolean(storeSettings?.preventLocalOversell) && projectedQty > availableStock) {
      notifyPos(
        'error',
        `Out of Stock: "${product.name}" has ${availableStock} available (requested ${projectedQty}).`
      );
      return false;
    }

    const baseUnitPrice =
      overrideUnitPriceCents !== undefined ? overrideUnitPriceCents : product.sellingPriceCents;

    setCartItems((prev) => {
      const existingIdx = prev.findIndex(
        (item) => item.productId === product.id && (item.variantId || null) === matchVariantId && !product.serialTrackingEnabled
      );
      if (existingIdx >= 0) {
        const updated = [...prev];
        const nextQty = Number((updated[existingIdx].quantity + effectiveAddQty).toFixed(3));
        updated[existingIdx] = applyLinePricingRules({
          ...updated[existingIdx],
          ...(overrideUnitPriceCents !== undefined
            ? { retailPriceCents: overrideUnitPriceCents, unitPriceCents: overrideUnitPriceCents }
            : {}),
          quantity: nextQty
        });
        return updated;
      }

      const newLine = applyLinePricingRules({
        id: `line_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        productId: product.id,
        variantId: product.variantId,
        batchId: resolvedScannedBatchId,
        variantName: product.variantName,
        size: product.size,
        color: product.color,
        dosageForm: product.dosageForm,
        strength: product.strength,
        name: product.name,
        sku: product.sku,
        barcode: product.barcode,
        unit: product.unit,
        isWeighingScale: Boolean(product.isWeighingScale),
        quantity: effectiveAddQty,
        unitCostCents: product.costPriceCents,
        retailPriceCents: baseUnitPrice,
        wholesalePriceCents: product.wholesalePriceCents || 0,
        unitPriceCents: baseUnitPrice,
        minPriceCents: product.minPriceCents,
        bundlePromo: product.bundlePromo,
        bulkTier: product.bulkTier,
        nearExpiryDiscountAppliedPct: nearExpiryPct,
        requiresPrescription: Boolean(product.requiresPrescription),
        isControlledMedicine: Boolean(product.isControlledMedicine),
        serialTrackingEnabled: Boolean(product.serialTrackingEnabled),
        warrantyDays: product.warrantyDays || 0,
        serialNumber: '',
        notes: '',
        productTaxRateId: product.taxRateId || undefined,
        taxRate: resolveEffectiveLineTaxRate(product, storeSettings)
      });
      return [...prev, newLine];
    });
    setSearchQuery('');
    return true;
  };

  // Unified Barcode Scan & Fast Search Processor (works identically from USB/Bluetooth Scan Gun & Search Form)
  const processBarcodeOrSearchCode = async (
    rawCode: string,
    source: 'SCANNER_GUN' | 'SEARCH_FORM'
  ) => {
    const trimmed = (rawCode || '').trim();
    if (!trimmed) return;

    const parsed = BarcodeParser.parse(trimmed);
    const found =
      (await POSBridge.products.lookupBarcode(parsed.itemCode, shift?.storeId)) ||
      (parsed.itemCode !== trimmed
        ? await POSBridge.products.lookupBarcode(trimmed, shift?.storeId)
        : null);

    if (found) {
      if (!isProductPermitted(found)) {
        notifyPos('error', `"${found.name}" requires an entitlement not active on this terminal license.`);
        return;
      }
      let qty: number | undefined = 1;
      let overrideUnitPriceCents: number | undefined = undefined;
      if (parsed.type === 'SCALE_WEIGHT_EMBEDDED' && parsed.embeddedWeightKg && parsed.embeddedWeightKg > 0) {
        qty = parsed.embeddedWeightKg;
      } else if (parsed.type === 'SCALE_PRICE_EMBEDDED' && parsed.embeddedPriceCents && parsed.embeddedPriceCents > 0) {
        if (found.sellingPriceCents > 0) {
          qty = Number((parsed.embeddedPriceCents / found.sellingPriceCents).toFixed(3));
        } else {
          qty = 1;
          overrideUnitPriceCents = parsed.embeddedPriceCents;
        }
      } else if (found.isWeighingScale) {
        // Loose / Custom Weight product scanned with standard EAN-13 label -> read scale or prompt portion picker
        qty = undefined;
      }
      const added = await handleAddToCart(found, qty, overrideUnitPriceCents);
      if (added && source === 'SCANNER_GUN') {
        notifyPos('success', `Scanned "${found.name}"${qty ? ` (+${qty} ${found.unit || 'PC'})` : ''}`);
      }
      return;
    }

    // Hardware barcode scanner or pure barcode digits should never fuzzy-match an unrelated product name
    if (source === 'SCANNER_GUN' || /^\d{6,18}$/.test(trimmed)) {
      notifyPos('error', `Barcode "${trimmed}" was not found in the active store catalog.`);
      if (source === 'SEARCH_FORM') setSearchQuery('');
      return;
    }

    const results = await POSBridge.products.search(trimmed, 20, shift?.storeId);
    const validResult = (results || []).find(isProductPermitted);
    if (validResult) {
      await handleAddToCart(validResult);
    } else {
      notifyPos('error', `No product found for "${trimmed}" in active store catalog.`);
    }
  };

  // Global USB / Bluetooth HID Barcode Scanner Gun Capture (no manual click on input required)
  const isPosScannerActive =
    activeNavTab === 'REGISTER' &&
    !showPaymentModal &&
    !showReceiptModal &&
    !showDrawerModal &&
    !showCustomerModal &&
    !showStoreMgmtModal &&
    !selectedProductForVariants &&
    !weightPickerDialog &&
    !posDialog;

  const { isScannerArmed, lastScannedCode, lastScannedAt } = useBarcodeScannerGun({
    enabled: isPosScannerActive,
    onScan: (scannedBarcode) => {
      processBarcodeOrSearchCode(scannedBarcode, 'SCANNER_GUN');
    }
  });

  // Barcode Scanning / Fast Search Form Submit
  const handleBarcodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    await processBarcodeOrSearchCode(searchQuery.trim(), 'SEARCH_FORM');
  };

  // Quantity updates
  const handleUpdateQty = (itemId: string, delta: number) => {
    setCartItems((prev) =>
      prev
        .map((item) => {
          if (item.id === itemId) {
            const newQty = Math.max(0, Number((item.quantity + delta).toFixed(3)));
            return newQty === 0 ? null : applyLinePricingRules({ ...item, quantity: newQty });
          }
          return item;
        })
        .filter(Boolean)
    );
  };

  const handleUpdateLineMeta = (itemId: string, patch: Partial<any>) => {
    setCartItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it)));
  };

  const handleRemoveItem = (itemId: string) => {
    setCartItems((prev) => prev.filter((it) => it.id !== itemId));
  };

  const handleClearCart = async () => {
    if (cartItems.length === 0) return;
    if (await requestConfirm('Void Current Order', 'Are you sure you want to clear all items from this current order?')) {
      setCartItems([]);
      setTransactionDiscountType(undefined);
      setTransactionDiscountValue(undefined);
      setExcludedChargeIds([]);
      setSelectedCustomer(null);
      setRxReference('');
      setActiveBillingTableId(null);
      setActiveBillingTableMeta(null);
      if (isRestaurantLicensed) setOrderMode('TAKEAWAY');
      setKeypadBuffer('');
    }
  };

  const handleParkCart = async () => {
    if (cartItems.length === 0) return;
    const label = await requestInput('Hold / Park Order', 'Enter a label or customer note for this held order:', `Order #${heldCarts.length + 1}`);
    if (label && label.trim()) {
      await POSBridge.parkedSales.save({
        storeId: shift?.storeId,
        registerId: shift?.registerId || 'REG-01',
        userId: user?.id,
        label: label.trim(),
        items: [...cartItems],
        customer: selectedCustomer
      });
      await loadHeldCarts();
      setCartItems([]);
      setSelectedCustomer(null);
      setRxReference('');
      notifyPos('success', `Order "${label.trim()}" parked.`);
    }
  };

  const handleRecallCart = async (held: any) => {
    if (cartItems.length > 0 && !(await requestConfirm('Replace Active Cart', 'Active sale contains items. Replace with this held order?'))) {
      return;
    }
    setCartItems(held.items || []);
    if (held.customer) setSelectedCustomer(held.customer);
    await POSBridge.parkedSales.delete(held.id, shift?.storeId);
    await loadHeldCarts();
  };

  const handleSelectTableForBilling = (table: any, order: any) => {
    if (order && order.items) {
      const mappedItems = order.items.map((it: any, idx: number) => {
        const matchedProd = catalogProducts.find((p) => p.id === it.productId);
        return {
          id: `line_table_${idx + 1}`,
          productId: it.productId,
          name: it.name,
          sku: it.sku || matchedProd?.sku || it.productId,
          barcode: matchedProd?.barcode || it.productId,
          quantity: it.quantity,
          unitCostCents: matchedProd?.costPriceCents || 0,
          retailPriceCents: it.unitPriceCents,
          unitPriceCents: it.unitPriceCents,
          notes: it.notes || '',
          productTaxRateId: it.taxRateId || matchedProd?.taxRateId || undefined,
          taxRate: resolveEffectiveLineTaxRate(matchedProd || it, storeSettings)
        };
      });
      setCartItems(mappedItems);
      setOrderMode('DINE_IN');
      setActiveBillingTableId(table.id);
      setActiveBillingTableMeta({
        tableId: table.id,
        tableNumber: table.tableNumber,
        waiterId: order.waiterId || table.activeWaiterId || undefined,
        waiterName: order.waiterName || table.activeWaiterName || undefined,
        kotOrderId: order.id,
        kotNumber: order.kotNumber || table.activeKotNumber || undefined
      });
      setActiveNavTab('REGISTER');
      setShowPaymentModal(true);
    }
  };

  const handleLoadBillingQueueTable = async (table: any) => {
    const order = await POSBridge.restaurant.getTableOrder(table.id);
    if (order && Array.isArray(order.items) && order.items.length > 0) {
      handleSelectTableForBilling(table, order);
    } else {
      setActiveNavTab('TABLES');
    }
  };

  const handleInitiateCheckout = async () => {
    if (cartItems.length === 0) return;
    const needsRx = isPharmacyLicensed && cartItems.some((it) => it.requiresPrescription || it.isControlledMedicine);
    if (needsRx && !rxReference.trim()) {
      const enteredRx = await requestInput(
        'Prescription / Controlled Medicine Required',
        'Enter Doctor Name or Rx Prescription Reference # to proceed:'
      );
      if (!enteredRx || !enteredRx.trim()) return;
      setRxReference(enteredRx.trim());
    }
    const missingSerial = hasSerialTracking && cartItems.find((it) => it.serialTrackingEnabled && !it.serialNumber?.trim());
    if (missingSerial) {
      const sn = await requestInput('Serial / IMEI Tracking', `Enter Serial / IMEI Number for "${missingSerial.name}":`);
      if (sn !== null && sn.trim()) {
        handleUpdateLineMeta(missingSerial.id, { serialNumber: sn.trim() });
      }
    }
    setShowPaymentModal(true);
  };

  // Keypad Handlers
  const handleKeypadPress = (val: string) => {
    if (val === 'BS') {
      setKeypadBuffer((prev) => prev.slice(0, -1));
    } else if (val === 'CLR') {
      setKeypadBuffer('');
    } else {
      if (keypadBuffer.length < 13) {
        setKeypadBuffer((prev) => prev + val);
      }
    }
  };

  const handleApplyKeypadQty = () => {
    const num = Number(keypadBuffer);
    if (!num || num <= 0 || cartItems.length === 0) return;
    const lastId = cartItems[cartItems.length - 1].id;
    setCartItems((prev) => prev.map((it) => (it.id === lastId ? applyLinePricingRules({ ...it, quantity: num }) : it)));
    setKeypadBuffer('');
  };

  const handleApplyKeypadDiscount = () => {
    const pct = Number(keypadBuffer);
    if (isNaN(pct) || pct < 0 || pct > 100) return;
    setTransactionDiscountType(DiscountType.PERCENTAGE);
    setTransactionDiscountValue(pct);
    setKeypadBuffer('');
  };

  const handleLookupKeypadBarcode = async () => {
    if (!keypadBuffer.trim()) return;
    const found = await POSBridge.products.lookupBarcode(keypadBuffer.trim(), shift?.storeId);
    if (found && isProductPermitted(found)) {
      await handleAddToCart(found);
      setKeypadBuffer('');
    } else {
      notifyPos('error', `No product found for code "${keypadBuffer}"`);
    }
  };

  // Checkout Execution
  const handleProcessSale = async (payments: any[]) => {
    setIsProcessingSale(true);
    try {
      const effectiveOrderMode = isRestaurantLicensed
        ? (activeBillingTableMeta ? 'DINE_IN' : orderMode === 'DINE_IN' && !activeBillingTableMeta ? 'TAKEAWAY' : orderMode)
        : undefined;

      const combinedNotes = [
        activeBillingTableMeta
          ? `Dine-In Settlement (${activeBillingTableMeta.tableNumber}${activeBillingTableMeta.kotNumber ? ` • KOT ${activeBillingTableMeta.kotNumber}` : ''}${activeBillingTableMeta.waiterName ? ` • Waiter: ${activeBillingTableMeta.waiterName}` : ''})`
          : isRestaurantLicensed && effectiveOrderMode === 'TAKEAWAY'
          ? `Direct Takeaway (Cashier: ${user?.fullName || user?.username || 'Cashier'})`
          : '',
        rxReference ? `Rx/Doctor Ref: ${rxReference}` : '',
        isRestaurantLicensed && effectiveOrderMode === 'DELIVERY' && (deliveryPhone || deliveryAddress)
          ? `Delivery: ${deliveryPhone} ${deliveryAddress}`
          : ''
      ].filter(Boolean).join(' | ') || undefined;

      const saleDto: any = {
        storeId: shift?.storeId || user?.storeId || 'store_default',
        registerId: shift?.registerId || 'REG-01',
        sessionId: shift?.id || '',
        userId: user?.id,
        customerId: selectedCustomer?.id,
        orderMode: effectiveOrderMode,
        tableId: activeBillingTableMeta?.tableId,
        tableNumber: activeBillingTableMeta?.tableNumber,
        waiterId: activeBillingTableMeta?.waiterId,
        waiterName: activeBillingTableMeta?.waiterName,
        kotOrderId: activeBillingTableMeta?.kotOrderId,
        deliveryInfo: isRestaurantLicensed && effectiveOrderMode === 'DELIVERY'
          ? { customerPhone: deliveryPhone, address: deliveryAddress }
          : undefined,
        enableFbrFiscal: isFbrLicensed,
        notes: combinedNotes,
        items: cartItems.map((it) => ({
          productId: it.productId,
          variantId: it.variantId,
          batchId: it.batchId,
          quantity: it.quantity,
          unitPriceCents: it.unitPriceCents,
          discountType: it.discountType,
          discountValue: it.discountValue,
          notes: it.notes || undefined,
          serialNumber: it.serialNumber || undefined,
          warrantyDays: it.warrantyDays || undefined
        })),
        payments: payments.map((p) => ({
          method: p.method,
          amountCents: p.amountCents,
          referenceNumber: p.referenceNumber
        })),
        transactionDiscountType,
        transactionDiscountValue,
        excludedChargeIds: excludedChargeIds.length > 0 ? excludedChargeIds : undefined
      };

      const settledTableSnap = activeBillingTableMeta ? { ...activeBillingTableMeta } : null;
      const res = await POSBridge.sales.createSale(saleDto);
      if (res.success && res.data) {
        const finalSale = {
          ...res.data.sale,
          orderMode: res.data.sale.orderMode || effectiveOrderMode,
          tableId: res.data.sale.tableId || settledTableSnap?.tableId,
          tableNumber: res.data.sale.tableNumber || settledTableSnap?.tableNumber,
          tableLabel: res.data.sale.tableNumber || settledTableSnap?.tableNumber,
          waiterId: res.data.sale.waiterId || settledTableSnap?.waiterId,
          waiterName: res.data.sale.waiterName || settledTableSnap?.waiterName,
          cashierName: user?.fullName || 'Cashier',
          customerName: selectedCustomer?.name,
          customerPhone: selectedCustomer?.phone,
          customerLoyaltyPoints: selectedCustomer?.loyaltyPoints,
          rxReference: rxReference || undefined,
          deliveryInfo: isRestaurantLicensed && effectiveOrderMode === 'DELIVERY'
            ? { customerPhone: deliveryPhone, address: deliveryAddress }
            : undefined,
          items: res.data.sale.items || cartCalculation.calculatedItems
        };
        setCompletedSale(finalSale);
        setCompletedChangeDue(res.data.changeDueCents);
        setShowPaymentModal(false);
        setShowReceiptModal(true);

        if (activeBillingTableId) {
          await POSBridge.restaurant.updateTableStatus(activeBillingTableId, 'AVAILABLE').catch(() => {});
          setActiveBillingTableId(null);
          setActiveBillingTableMeta(null);
          setOrderMode('TAKEAWAY');
          loadBillingTablesQueue();
        }

        try {
          const hasCashPayment = payments.some((p) => p.method === PaymentMethod.CASH);
          if (hasCashPayment) {
            POSBridge.hardware.kickDrawer(0);
          }

          if (storeSettings?.receiptConfig?.autoPrintOnCheckout !== false) {
            POSBridge.hardware.printReceipt({
              storeName: storeSettings?.receiptHeader || storeSettings?.name || licensePayload?.business_name || 'Billmate POS',
              headerTagline: storeSettings?.receiptConfig?.headerTagline || '',
              address: storeSettings?.address || storeSettings?.city || '',
              phone: storeSettings?.phone || '',
              ntn: storeSettings?.taxRegistrationNumber || '',
              footerNote: storeSettings?.receiptFooter || undefined,
              invoiceNumber: finalSale.invoiceNumber,
              registerId: finalSale.registerId || shift?.registerId || 'REG-01',
              orderMode: finalSale.orderMode || effectiveOrderMode,
              tableLabel: finalSale.tableNumber || finalSale.tableLabel,
              waiterName: finalSale.waiterName,
              fbrInvoiceNumber: finalSale.fbrInvoiceNumber || finalSale.fbr_invoice_number,
              fbrQrData: finalSale.fbrQrData || finalSale.fbr_qr_data,
              createdAt: finalSale.createdAt,
              cashierName: user?.fullName || 'Cashier',
              customerName: selectedCustomer?.name,
              customerPhone: selectedCustomer?.phone,
              items: (finalSale.items || []).map((it: any) => ({
                name: it.name || it.product_name,
                sku: it.sku || it.product_sku,
                quantity: it.quantity,
                unitPriceCents: it.unitPriceCents || it.unit_price_cents,
                discountCents: it.discountCents || it.discount_cents || 0,
                netAmountCents: it.netAmountCents ?? ((it.unitPriceCents || it.unit_price_cents) * it.quantity - (it.discountCents || it.discount_cents || 0)),
                totalCents: it.totalCents || it.total_cents,
                notes: it.notes,
                serialNumber: it.serialNumber || it.serial_number,
                warrantyDays: it.warrantyDays || it.warranty_days
              })),
              subtotalCents: finalSale.subtotalCents,
              discountCents: finalSale.discountCents,
              taxCents: finalSale.taxCents,
              posChargesCents: finalSale.posChargesCents || 0,
              appliedCharges: finalSale.appliedCharges || [],
              totalCents: finalSale.totalCents,
              paidCents: payments.reduce((acc, p) => acc + p.amountCents, 0),
              changeCents: res.data.changeDueCents,
              payments: payments.map((p) => ({ method: p.method, amountCents: p.amountCents })),
              receiptConfig: storeSettings?.receiptConfig,
              kickDrawer: hasCashPayment
            });
          }
        } catch (hwErr) {
          console.warn('Hardware notice:', hwErr);
        }

        setCartItems([]);
        setSelectedCustomer(null);
        setRxReference('');
        setDeliveryPhone('');
        setDeliveryAddress('');
        setTransactionDiscountType(undefined);
        setTransactionDiscountValue(undefined);
        setExcludedChargeIds([]);
        setKeypadBuffer('');
        POSBridge.products.search('', 500, shift?.storeId).then((prods) => setCatalogProducts(prods || [])).catch(() => {});
      } else {
        notifyPos('error', `Sale failed: ${res.error}`);
      }
    } catch (err: any) {
      notifyPos('error', `Sale error: ${err.message}`);
    } finally {
      setIsProcessingSale(false);
    }
  };

  // Keyboard Shortcuts
  useEffect(() => {
    const handleGlobalKeys = (e: KeyboardEvent) => {
      if (showPaymentModal || showReceiptModal || showDrawerModal || showCustomerModal || showStoreMgmtModal) return;

      if (e.key === 'F2') {
        e.preventDefault();
        barcodeInputRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        if (onBackToAdminHub) {
          onBackToAdminHub();
        } else {
          setStoreMgmtInitialTab('SALES');
          setShowStoreMgmtModal((prev) => !prev);
        }
      } else if (e.key === 'F8') {
        e.preventDefault();
        handleParkCart();
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleClearCart();
      } else if (e.key === 'F10') {
        e.preventDefault();
        setShowDrawerModal(true);
      } else if ((e.key === ' ' || e.key === 'F12') && cartItems.length > 0) {
        if (document.activeElement !== barcodeInputRef.current) {
          e.preventDefault();
          setShowPaymentModal(true);
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeys);
    return () => window.removeEventListener('keydown', handleGlobalKeys);
  }, [cartItems, showPaymentModal, showReceiptModal, showDrawerModal, showCustomerModal, showStoreMgmtModal, heldCarts]);

  // Product category icon resolver
  const getProductIcon = (prod: any) => {
    const name = (prod.name || '').toLowerCase();
    const cat = (prod.categoryName || '').toLowerCase();
    if (cat.includes('apparel') || name.includes('kurta') || name.includes('suit') || name.includes('shirt') || name.includes('waistcoat') || name.includes('shawl') || name.includes('pant') || name.includes('denim') || prod.variants?.length > 0) {
      return <Layers size={26} color="#818cf8" />;
    }
    if (cat.includes('restaurant') || name.includes('karahi') || name.includes('biryani') || name.includes('naan') || name.includes('drink')) {
      return <Utensils size={26} color="#fbbf24" />;
    }
    if (cat.includes('grocery') || name.includes('rice') || name.includes('milk') || name.includes('masala')) {
      return <Package size={26} color="#34d399" />;
    }
    if (name.includes('headset') || name.includes('audio') || name.includes('sound')) return <Headphones size={26} color="#60a5fa" />;
    if (name.includes('laptop') || name.includes('macbook') || name.includes('computer')) return <Laptop size={26} color="#a78bfa" />;
    if (name.includes('phone') || name.includes('iphone') || name.includes('samsung')) return <Smartphone size={26} color="#34d399" />;
    if (name.includes('watch') || name.includes('smartwatch')) return <Watch size={26} color="#f472b6" />;
    if (name.includes('cable') || name.includes('charger') || name.includes('usb')) return <Cable size={26} color="#38bdf8" />;
    if (name.includes('mouse') || name.includes('trackpad')) return <Mouse size={26} color="#fbbf24" />;
    if (name.includes('service') || name.includes('repair')) return <Wrench size={26} color="#f87171" />;
    return <Package size={26} color="#94a3b8" />;
  };

  // Helper to filter out items requiring unlicensed specialized engines
  const isProductPermitted = (p: any): boolean => {
    // If product is a controlled narcotic medicine and pharmacy is not licensed
    if (p.isControlledMedicine && !isPharmacyLicensed) return false;
    // If product has fabric/tailoring matrix and boutique is not licensed
    if (p.fabric && !isBoutiqueLicensed && !isGeneralRetailLicensed) return false;
    // All other products (standard retail, grocery, snacks, electronics, user-created items) are allowed
    return true;
  };

  // Base catalog strictly filtered to store's licensed vertical(s)
  const scopedProducts = catalogProducts.filter(isProductPermitted);

  // Default vertical-tailored categories
  const defaultCategoryTabs = isBoutiqueLicensed && !isGroceryLicensed && !isRestaurantLicensed && !isPharmacyLicensed
    ? ['ALL', "Men's Kurtas", "Women's Lawn & Suits", 'Formal Shirts', 'Waistcoats & Sherwanis', 'Pants & Denim', 'Shawls & Dupattas']
    : isRestaurantLicensed && !isGroceryLicensed && !isBoutiqueLicensed
    ? ['ALL', 'Starters', 'Main Course', 'BBQ & Karahi', 'Breads & Naan', 'Beverages', 'Desserts']
    : isPharmacyLicensed && !isGroceryLicensed && !isBoutiqueLicensed && !isRestaurantLicensed
    ? ['ALL', 'Tablets & Capsules', 'Syrups & Suspensions', 'Injections', 'OTC & Supplements']
    : isGroceryLicensed && !isBoutiqueLicensed && !isRestaurantLicensed && !isPharmacyLicensed
    ? ['ALL', 'Staples & Grains', 'Dairy & Milk', 'Spices & Recipe Mix', 'Snacks & Beverages']
    : ['ALL', 'Apparel', 'Grocery', 'Pharmacy', 'Restaurant', 'Electronics', 'Clearance'];

  // Dynamically include any custom categories present in the store's products
  const dynamicCategories = Array.from(
    new Set(
      scopedProducts
        .map((p) => p.categoryName)
        .filter((c): c is string => Boolean(c && c !== 'General' && !defaultCategoryTabs.some((t) => t.toLowerCase() === c.toLowerCase())))
    )
  );
  const activeCategoryTabs = [...defaultCategoryTabs, ...dynamicCategories];

  // Filtered by selected Category tab and live Search / Barcode query
  const categoryScopedProducts = activeCategory === 'ALL'
    ? scopedProducts
    : scopedProducts.filter((p) => {
        const cat = (p.categoryName || '').toLowerCase();
        const nm = (p.name || '').toLowerCase();
        const active = activeCategory.toLowerCase();

        // Exact or partial category match (for dynamic or custom categories like Electronics, Hardware, etc.)
        if (cat === active || cat.includes(active) || active.includes(cat)) return true;
        if (nm.includes(active)) return true;

        // Boutique categories
        if (active.includes('kurta')) return cat.includes('kurta') || nm.includes('kurta');
        if (active.includes('lawn') || active.includes('suit') || active.includes('kurti')) return nm.includes('lawn') || nm.includes('suit') || nm.includes('kurti') || cat.includes('lawn') || cat.includes('suit');
        if (active.includes('shirt')) return nm.includes('shirt') || cat.includes('shirt');
        if (active.includes('waistcoat') || active.includes('sherwani')) return nm.includes('waistcoat') || nm.includes('sherwani') || cat.includes('waistcoat');
        if (active.includes('pant') || active.includes('denim')) return nm.includes('pant') || nm.includes('denim') || nm.includes('trouser') || cat.includes('pant') || cat.includes('denim');
        if (active.includes('shawl') || active.includes('dupatta')) return nm.includes('shawl') || nm.includes('dupatta') || nm.includes('pashmina') || cat.includes('shawl');
        
        // Restaurant categories
        if (active.includes('starter')) return cat.includes('starter') || nm.includes('starter') || nm.includes('roll') || nm.includes('soup');
        if (active.includes('main')) return cat.includes('main') || nm.includes('karahi') || nm.includes('biryani') || nm.includes('handi');
        if (active.includes('bbq') || active.includes('karahi')) return nm.includes('bbq') || nm.includes('karahi') || nm.includes('tikka') || nm.includes('kebab');
        if (active.includes('bread') || active.includes('naan')) return nm.includes('naan') || nm.includes('roti') || nm.includes('paratha');
        if (active.includes('beverage') || active.includes('drink')) return nm.includes('drink') || nm.includes('coke') || nm.includes('water') || nm.includes('juice') || nm.includes('tea');

        // Pharmacy categories
        if (active.includes('tablet') || active.includes('capsule')) return nm.includes('tablet') || nm.includes('tab') || nm.includes('cap') || (p.unit || '').toUpperCase() === 'BOX';
        if (active.includes('syrup') || active.includes('suspension')) return nm.includes('susp') || nm.includes('syrup') || (p.unit || '').toUpperCase() === 'BOTTLE';

        // Grocery categories
        if (active.includes('staple') || active.includes('grain')) return p.isWeighingScale || nm.includes('rice') || nm.includes('flour') || nm.includes('daal');
        if (active.includes('dairy') || active.includes('milk')) return nm.includes('milk') || nm.includes('butter') || nm.includes('cheese');
        if (active.includes('spice') || active.includes('recipe')) return nm.includes('masala') || nm.includes('shan') || nm.includes('recipe');
        if (active.includes('snack') || active.includes('beverage')) return nm.includes('snack') || nm.includes('chip') || nm.includes('drink') || nm.includes('biscuit') || nm.includes('juice');

        return false;
      });

  const normalizedPosSearch = searchQuery.trim().toLowerCase();
  const filteredProducts = !normalizedPosSearch
    ? categoryScopedProducts
    : categoryScopedProducts.filter((p) => {
        const nm = (p.name || '').toLowerCase();
        const skuVal = (p.sku || '').toLowerCase();
        const bcVal = (p.barcode || '').toLowerCase();
        const urVal = (p.urduName || '').toLowerCase();
        const catVal = (p.categoryName || '').toLowerCase();
        if (
          nm.includes(normalizedPosSearch) ||
          skuVal.includes(normalizedPosSearch) ||
          bcVal.includes(normalizedPosSearch) ||
          urVal.includes(normalizedPosSearch) ||
          catVal.includes(normalizedPosSearch)
        ) {
          return true;
        }
        if (Array.isArray(p.variants)) {
          return p.variants.some(
            (v: any) =>
              (v.barcode || '').toLowerCase().includes(normalizedPosSearch) ||
              (v.sku || '').toLowerCase().includes(normalizedPosSearch) ||
              (v.variantName || '').toLowerCase().includes(normalizedPosSearch)
          );
        }
        return false;
      });

  return (
    <div style={{ display: 'flex', width: '100%', height: '100%', backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)', overflow: 'hidden' }}>
      
      {/* 1. Left Collapsible Modern Sidebar */}
      <aside style={{
        width: isSidebarCollapsed ? '72px' : '220px',
        backgroundColor: 'var(--bg-sidebar)',
        borderRight: '1px solid var(--border-subtle)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        transition: 'width 0.2s ease',
        flexShrink: 0,
        zIndex: 20
      }}>
        {/* Top: Station Header & Nav */}
        <div>
          {/* Station Brand Title & Collapse Button */}
          <div style={{
            height: '60px',
            padding: '0 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid var(--border-subtle)'
          }}>
            {!isSidebarCollapsed && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                <BillmateLogo size={28} />
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-primary)' }}>
                    Cashier Station
                  </div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                    Register #{shift?.registerId || '01'}
                  </div>
                </div>
              </div>
            )}
            {isSidebarCollapsed && (
              <div style={{ margin: '0 auto' }}>
                <BillmateLogo size={26} />
              </div>
            )}
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
              style={{
                background: 'var(--bg-surface-elevated)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '6px',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                padding: '4px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
              title={isSidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            >
              {isSidebarCollapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
            </button>
          </div>

          {/* Navigation Items */}
          <nav style={{ padding: '12px 8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {[
              { id: 'REGISTER', label: 'Register', icon: <LayoutGrid size={17} /> },
              ...(canAccessFloorTables ? [{ id: 'TABLES', label: 'Floor & Tables', icon: <Utensils size={17} /> }] : []),
              ...(isBoutiqueLicensed && user?.role === 'TAILOR' ? [{ id: 'FIT_GUIDE', label: 'Sizing & Fit Guide', icon: <Layers size={17} /> }] : []),
              { id: 'ORDERS', label: 'Orders', icon: <ShoppingBag size={17} /> },
              { id: 'HISTORY', label: 'History', icon: <History size={17} /> },
              { id: 'TASKS', label: 'Tasks', icon: <CheckSquare size={17} /> },
              { id: 'SUPPORT', label: 'Support', icon: <HelpCircle size={17} /> }
            ].map((nav) => {
              const isActive = activeNavTab === nav.id;
              return (
                <button
                  key={nav.id}
                  type="button"
                  onClick={() => {
                    if (nav.id === 'FIT_GUIDE') {
                      setStoreMgmtInitialTab('BOUTIQUE');
                      setShowStoreMgmtModal(true);
                      return;
                    }
                    if (nav.id === 'ORDERS' || nav.id === 'HISTORY') {
                      setStoreMgmtInitialTab('SALES');
                      setShowStoreMgmtModal(true);
                      return;
                    }
                    setActiveNavTab(nav.id as any);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    width: '100%',
                    padding: isSidebarCollapsed ? '10px 0' : '10px 14px',
                    justifyContent: isSidebarCollapsed ? 'center' : 'flex-start',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: isActive ? 'rgba(6, 182, 212, 0.16)' : 'transparent',
                    color: isActive ? 'var(--accent-cyan)' : 'var(--text-secondary)',
                    fontWeight: isActive ? 700 : 500,
                    fontSize: '12px',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center' }}>{nav.icon}</span>
                  {!isSidebarCollapsed && <span>{nav.label}</span>}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Actions: Lock Station & Sign Out */}
        <div style={{ padding: '12px 8px', borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {onBackToAdminHub && (
            <button
              type="button"
              onClick={onBackToAdminHub}
              style={{
                width: '100%',
                padding: '8px 12px',
                borderRadius: '8px',
                border: '1px solid var(--border-subtle)',
                backgroundColor: 'var(--bg-surface-elevated)',
                color: 'var(--text-secondary)',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                justifyContent: isSidebarCollapsed ? 'center' : 'flex-start'
              }}
              title="Admin Hub (F4)"
            >
              <Layers size={15} />
              {!isSidebarCollapsed && <span>Admin Hub</span>}
            </button>
          )}

          <button
            type="button"
            onClick={onLogout}
            style={{
              width: '100%',
              padding: '9px 12px',
              borderRadius: '8px',
              border: 'none',
              background: 'linear-gradient(135deg, var(--accent-indigo), var(--accent-indigo-hover))',
              color: '#ffffff',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              justifyContent: isSidebarCollapsed ? 'center' : 'flex-start',
              boxShadow: 'var(--shadow-glow-indigo)'
            }}
            title="Lock Station"
          >
            <Lock size={15} />
            {!isSidebarCollapsed && <span>Lock Station</span>}
          </button>

          <button
            type="button"
            onClick={onLogout}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: '8px',
              border: 'none',
              background: 'transparent',
              color: 'var(--text-muted)',
              fontSize: '11px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              justifyContent: isSidebarCollapsed ? 'center' : 'flex-start'
            }}
          >
            <LogOut size={14} />
            {!isSidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* 2. Main Workstation Area */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {/* Top Header Bar */}
        <header style={{
          height: '60px',
          padding: '0 20px',
          backgroundColor: 'var(--bg-surface)',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px'
        }}>
          {/* Global Search & Barcode Scan Input + Hands-Free HID Scanner Status */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, maxWidth: '610px' }}>
            <form onSubmit={handleBarcodeSubmit} style={{ flex: 1, position: 'relative' }}>
              <Search size={16} color="var(--text-muted)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                ref={barcodeInputRef}
                data-barcode-input="true"
                type="text"
                placeholder="Search products or scan barcode anywhere (F2)..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="form-input"
                style={{ paddingLeft: '36px', height: '38px', fontSize: '13px', backgroundColor: 'var(--input-bg)' }}
                autoFocus
              />
            </form>
            <div
              title={
                isScannerArmed
                  ? 'Hands-Free USB/Bluetooth Barcode Scanner Active — Scan at any time without clicking the search box'
                  : 'Barcode Scanner Paused while dialog is open'
              }
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                height: '36px',
                padding: '0 11px',
                borderRadius: '9px',
                fontSize: '11px',
                fontWeight: 700,
                whiteSpace: 'nowrap',
                backgroundColor:
                  lastScannedAt && Date.now() - lastScannedAt < 3500
                    ? 'rgba(16, 185, 129, 0.16)'
                    : isScannerArmed
                    ? 'rgba(6, 182, 212, 0.10)'
                    : 'var(--bg-surface-elevated)',
                color:
                  lastScannedAt && Date.now() - lastScannedAt < 3500
                    ? 'var(--accent-emerald)'
                    : isScannerArmed
                    ? 'var(--accent-cyan)'
                    : 'var(--text-muted)',
                border: `1px solid ${
                  lastScannedAt && Date.now() - lastScannedAt < 3500
                    ? 'rgba(16, 185, 129, 0.35)'
                    : isScannerArmed
                    ? 'rgba(6, 182, 212, 0.28)'
                    : 'var(--border-subtle)'
                }`
              }}
            >
              <Scan size={13} />
              <span>
                {lastScannedCode && Date.now() - lastScannedAt < 3500
                  ? `Scanned: ${lastScannedCode}`
                  : isScannerArmed
                  ? 'Scanner Ready'
                  : 'Scanner Paused'}
              </span>
            </div>
          </div>

          {/* Top Right Action & Cashier Profile */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {/* Automatic Real-Time In-Store Multi-Till Mesh Indicator */}
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '5px 12px',
                borderRadius: '20px',
                fontSize: '11px',
                fontWeight: 600,
                backgroundColor: syncStatus.activePeersCount > 0
                  ? 'rgba(16, 185, 129, 0.12)'
                  : syncStatus.pendingOutboxCount > 0
                  ? 'rgba(245, 158, 11, 0.12)'
                  : 'rgba(99, 102, 241, 0.08)',
                color: syncStatus.activePeersCount > 0
                  ? '#10b981'
                  : syncStatus.pendingOutboxCount > 0
                  ? '#f59e0b'
                  : '#818cf8',
                border: `1px solid ${
                  syncStatus.activePeersCount > 0
                    ? 'rgba(16, 185, 129, 0.3)'
                    : syncStatus.pendingOutboxCount > 0
                    ? 'rgba(245, 158, 11, 0.3)'
                    : 'rgba(99, 102, 241, 0.2)'
                }`
              }}
              title={`In-Store LAN Mesh: ${syncStatus.activePeersCount} Peer Till(s) Connected. Automatic Real-Time Synchronization is Active.`}
            >
              <span
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  backgroundColor: syncStatus.activePeersCount > 0
                    ? '#10b981'
                    : syncStatus.pendingOutboxCount > 0
                    ? '#f59e0b'
                    : '#818cf8',
                  boxShadow: syncStatus.activePeersCount > 0 ? '0 0 6px #10b981' : undefined
                }}
              />
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                {syncStatus.activePeersCount > 0 ? (
                  `In-Store Mesh Active • ${syncStatus.activePeersCount + 1} Cashiers Synced (Live)`
                ) : syncStatus.pendingOutboxCount > 0 ? (
                  <>
                    <RefreshCw size={11} />
                    <span>Auto-Syncing ({syncStatus.pendingOutboxCount} pending)...</span>
                  </>
                ) : (
                  'In-Store Mesh Active • 1 Till (Live)'
                )}
              </span>
            </div>

            <LeaseStatusHeaderBadge />

            <ThemeSwitcher compact={true} />

            <ExpiryNotificationsBell
              storeId={shift?.storeId || user?.storeId}
              onNavigateToInventory={
                onBackToAdminHub
                  ? () => onBackToAdminHub()
                  : () => {
                      setStoreMgmtInitialTab('PRODUCTS');
                      setShowStoreMgmtModal(true);
                    }
              }
            />

            {canManageShiftDrawer && (
              <button
                type="button"
                className="btn-secondary"
                style={{ height: '36px', padding: '0 12px', fontSize: '11px' }}
                onClick={() => setShowDrawerModal(true)}
                title="Drawer Float & Movements (F10)"
              >
                <CreditCard size={13} />
                <span>Drawer (F10)</span>
              </button>
            )}

            {/* Operator Chip */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '4px 10px 4px 6px',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '20px'
            }}>
              <div style={{
                width: '28px',
                height: '28px',
                borderRadius: '50%',
                backgroundColor: '#6366f1',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: '12px'
              }}>
                {(user?.fullName || 'C')[0]}
              </div>
              <div style={{ textAlign: 'left', lineHeight: '1.2' }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)' }}>
                  {user?.fullName || 'Jane Doe'}
                </div>
                <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                  {user?.role || 'Cashier 01'}
                </div>
              </div>
            </div>
          </div>
        </header>

        {/* 3. Catalog (Left) + Current Sale & Keypad (Right) OR Floor / Tasks / Support Views */}
        {activeNavTab === 'TABLES' ? (
          <RestaurantFloorView
            currentUser={user}
            onSelectTableForBilling={handleSelectTableForBilling}
            onBackToRegister={() => setActiveNavTab('REGISTER')}
          />
        ) : activeNavTab === 'TASKS' ? (
          <div style={{ flex: 1, padding: '24px', overflowY: 'auto' }}>
            <div style={{ maxWidth: '760px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>Cashier Station Checklist & Operational Tasks</h2>
                <button type="button" className="btn-primary" onClick={() => setActiveNavTab('REGISTER')}>Back to Register</button>
              </div>
              <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div><strong>Active Shift:</strong> {shift?.status || 'OPEN'} on Register <span className="mono">{shift?.registerId || 'REG-01'}</span></div>
                <div><strong>Held / Parked Orders:</strong> {heldCarts.length} waiting for recall</div>
                <div><strong>Outbox Sync Queue:</strong> {syncStatus.pendingOutboxCount} event(s) pending replication</div>
                <div><strong>Low Stock Alerts:</strong> {scopedProducts.filter((p) => (p.currentStock || 0) <= (p.lowStockThreshold || 10)).length} item(s) at or below reorder threshold</div>
              </div>
            </div>
          </div>
        ) : activeNavTab === 'SUPPORT' ? (
          <div style={{ flex: 1, padding: '24px', overflowY: 'auto' }}>
            <SupportAndDiagnosticsPanel
              licensePayload={licensePayload}
              storeName={storeSettings?.name}
              registerId={shift?.registerId || 'REG-01'}
              onBack={() => setActiveNavTab('REGISTER')}
            />
          </div>
        ) : (
          <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr 405px', overflow: 'hidden' }}>
            
            {/* Left: Product Catalog */}
            <div style={{ display: 'flex', flexDirection: 'column', backgroundColor: 'var(--bg-canvas)', borderRight: '1px solid var(--border-subtle)', overflow: 'hidden' }}>
            
            {/* Category Filter Chips */}
            <div style={{
              padding: '12px 20px',
              display: 'flex',
              gap: '8px',
              overflowX: 'auto',
              borderBottom: '1px solid var(--border-subtle)',
              backgroundColor: 'var(--bg-surface)',
              flexShrink: 0
            }}>
              {activeCategoryTabs.map((cat) => {
                const isActive = activeCategory.toLowerCase() === cat.toLowerCase();
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(cat)}
                    style={{
                      padding: '7px 16px',
                      borderRadius: '8px',
                      border: isActive ? '1px solid rgba(99, 102, 241, 0.5)' : '1px solid var(--border-subtle)',
                      backgroundColor: isActive ? '#6366f1' : 'var(--bg-surface-elevated)',
                      color: isActive ? '#ffffff' : 'var(--text-secondary)',
                      fontSize: '12px',
                      fontWeight: isActive ? 700 : 500,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      boxShadow: isActive ? '0 2px 10px rgba(99, 102, 241, 0.35)' : 'none',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    {cat === 'ALL' ? 'All Products' : cat}
                  </button>
                );
              })}
            </div>

            {/* Products Grid */}
            <div style={{
              flex: 1,
              padding: '16px 20px',
              overflowY: 'auto',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
              gap: '16px',
              alignContent: 'start'
            }}>
              {filteredProducts.map((prod) => {
                const hasVariants = prod.variants && prod.variants.length > 0;
                const inStock = (prod.currentStock || 0) > 0;
                return (
                  <div
                    key={prod.id}
                    onClick={() => handleAddToCart(prod)}
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: hasVariants ? '1px solid var(--border-accent)' : '1px solid var(--border-subtle)',
                      borderRadius: '12px',
                      padding: '14px',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      minHeight: '200px',
                      position: 'relative',
                      overflow: 'hidden',
                      boxShadow: 'var(--shadow-card)',
                      transition: 'all 0.18s ease'
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.transform = 'translateY(-2px)';
                      e.currentTarget.style.borderColor = hasVariants ? 'rgba(99, 102, 241, 0.65)' : 'var(--border-strong)';
                      e.currentTarget.style.boxShadow = hasVariants ? '0 8px 24px -2px rgba(99, 102, 241, 0.35)' : '0 8px 20px rgba(0, 0, 0, 0.5)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.transform = 'translateY(0)';
                      e.currentTarget.style.borderColor = hasVariants ? 'rgba(99, 102, 241, 0.35)' : 'var(--border-subtle)';
                      e.currentTarget.style.boxShadow = hasVariants ? '0 4px 18px -3px rgba(99, 102, 241, 0.2)' : '0 4px 14px rgba(0, 0, 0, 0.35)';
                    }}
                  >
                    {/* Top Icon & Matrix/Stock Badge */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px' }}>
                      <div style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '9px',
                        backgroundColor: hasVariants ? 'rgba(99, 102, 241, 0.15)' : 'var(--bg-surface-elevated)',
                        border: hasVariants ? '1px solid rgba(99, 102, 241, 0.3)' : '1px solid var(--border-subtle)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}>
                        {getProductIcon(prod)}
                      </div>

                      {hasVariants ? (
                        <span style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          padding: '3px 8px',
                          borderRadius: '6px',
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent-text)',
                          border: '1px solid var(--border-accent)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          whiteSpace: 'nowrap'
                        }}>
                          <Sparkles size={11} color="var(--accent-indigo)" /> {prod.variants.length} Matrix SKUs
                        </span>
                      ) : (
                        <span style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          padding: '3px 8px',
                          borderRadius: '6px',
                          backgroundColor: inStock ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                          color: inStock ? 'var(--accent-emerald)' : 'var(--accent-rose)',
                          border: `1px solid ${inStock ? 'rgba(16, 185, 129, 0.25)' : 'rgba(239, 68, 68, 0.25)'}`,
                          whiteSpace: 'nowrap'
                        }}>
                          {inStock ? `${prod.currentStock} in stock` : 'OUT OF STOCK'}
                        </span>
                      )}
                    </div>

                    {/* Product Name & SKU / Fabric */}
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '10px' }}>
                      <div
                        title={prod.name}
                        style={{
                          fontSize: '13.5px',
                          fontWeight: 700,
                          color: 'var(--text-primary)',
                          lineHeight: '1.35',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          minHeight: '35px'
                        }}
                      >
                        {prod.name}
                      </div>

                      {prod.urduName && (
                        <div style={{
                          fontSize: '11px',
                          color: 'var(--text-secondary)',
                          direction: 'rtl',
                          textAlign: 'right',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}>
                          {prod.urduName}
                        </div>
                      )}

                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px', marginTop: '2px' }}>
                        {prod.fabric && (
                          <span style={{
                            fontSize: '10px',
                            fontWeight: 600,
                            color: 'var(--accent-text)',
                            backgroundColor: 'var(--accent-soft)',
                            padding: '2px 7px',
                            borderRadius: '5px',
                            border: '1px solid var(--border-accent)',
                            maxWidth: '100%',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}>
                            {prod.fabric}
                          </span>
                        )}
                        <span className="mono" style={{
                          fontSize: '10px',
                          color: 'var(--text-muted)',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-subtle)',
                          padding: '2px 6px',
                          borderRadius: '4px'
                        }}>
                          {prod.sku}
                        </span>
                        {isPharmacyLicensed && prod.rackLocation && (
                          <span style={{ fontSize: '9px', fontWeight: 700, color: 'var(--accent-cyan)', backgroundColor: 'rgba(6, 182, 212, 0.12)', padding: '2px 5px', borderRadius: '4px' }}>
                            Rack {prod.rackLocation}
                          </span>
                        )}
                        {isPharmacyLicensed && (prod.requiresPrescription || prod.isControlledMedicine) && (
                          <span style={{ fontSize: '9px', fontWeight: 700, color: 'var(--accent-rose)', backgroundColor: 'rgba(239, 68, 68, 0.14)', padding: '2px 5px', borderRadius: '4px' }}>
                            Rx
                          </span>
                        )}
                        {(prod.isWeighingScale || prod.unit === 'KG' || prod.unit === '500G') && (
                          <span style={{ fontSize: '9px', fontWeight: 700, color: 'var(--accent-emerald)', backgroundColor: 'rgba(16, 185, 129, 0.14)', padding: '2px 6px', borderRadius: '4px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                            <Scale size={10} />
                            <span>
                              {prod.isWeighingScale
                                ? 'Custom Weight (/kg)'
                                : prod.unit === '500G'
                                  ? '500 g'
                                  : '1 kg'}
                            </span>
                          </span>
                        )}
                        {prod.expiryStatus === 'EXPIRED' && (
                          <span style={{ fontSize: '9px', fontWeight: 800, color: 'var(--accent-rose)', backgroundColor: 'rgba(239, 68, 68, 0.15)', padding: '2px 5px', borderRadius: '4px' }}>
                            EXPIRED
                          </span>
                        )}
                        {(prod.expiryStatus === 'EXPIRING_CRITICAL' || prod.expiryStatus === 'EXPIRING_SOON') && (
                          <span style={{ fontSize: '9px', fontWeight: 700, color: 'var(--accent-amber)', backgroundColor: 'rgba(245, 158, 11, 0.15)', padding: '2px 5px', borderRadius: '4px' }}>
                            Exp {prod.daysUntilExpiry}d
                          </span>
                        )}
                        {prod.bundlePromo && (
                          <span style={{ fontSize: '9px', fontWeight: 700, color: 'var(--accent-amber)', backgroundColor: 'rgba(245, 158, 11, 0.15)', padding: '2px 5px', borderRadius: '4px' }}>
                            Promo {prod.bundlePromo}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Price Tag & Action Button */}
                    <div style={{
                      marginTop: 'auto',
                      paddingTop: '10px',
                      borderTop: '1px solid var(--border-subtle)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px'
                    }}>
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        <span style={{ fontSize: '9px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600 }}>Price</span>
                        <span className="mono" style={{ fontSize: '14px', fontWeight: 800, color: 'var(--price-text)', letterSpacing: '-0.02em' }}>
                          {Money.formatPKR(prod.sellingPriceCents)}
                        </span>
                      </div>

                      {hasVariants ? (
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            fontSize: '11px',
                            fontWeight: 700,
                            padding: '6px 12px',
                            borderRadius: '7px',
                            background: 'linear-gradient(135deg, var(--accent-indigo), var(--accent-indigo-hover))',
                            color: '#ffffff',
                            border: '1px solid rgba(255, 255, 255, 0.16)',
                            boxShadow: 'var(--shadow-glow-indigo)',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          <Layers size={12} /> Select Matrix
                        </div>
                      ) : (
                        <div
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '7px',
                            backgroundColor: inStock ? 'rgba(6, 182, 212, 0.14)' : 'var(--bg-surface-elevated)',
                            border: inStock ? '1px solid rgba(6, 182, 212, 0.3)' : '1px solid var(--border-subtle)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: inStock ? 'var(--accent-cyan)' : 'var(--text-muted)'
                          }}
                        >
                          <Plus size={14} />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {filteredProducts.length === 0 && (
                <div style={{
                  gridColumn: '1 / -1',
                  padding: '60px 20px',
                  textAlign: 'center',
                  color: 'var(--text-muted)'
                }}>
                  <Layers size={36} color="rgba(99, 102, 241, 0.4)" style={{ margin: '0 auto 12px auto' }} />
                  <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    No products found in this category
                  </div>
                  <div style={{ fontSize: '12px' }}>
                    Try selecting another category tab above.
                  </div>
                </div>
              )}
            </div>

            {/* Held Orders Bar */}
            {heldCarts.length > 0 && (
              <div style={{
                padding: '10px 20px',
                backgroundColor: 'var(--bg-surface)',
                borderTop: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                gap: '10px'
              }}>
                <span style={{ fontSize: '11px', color: '#f59e0b', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <PauseCircle size={13} /> Held Orders ({heldCarts.length}):
                </span>
                <div style={{ display: 'flex', gap: '8px', overflowX: 'auto' }}>
                  {heldCarts.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '3px 8px', fontSize: '10px' }}
                      onClick={() => handleRecallCart(h)}
                    >
                      {h.label} ({Money.formatPKR(h.totalCents)})
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right: Current Sale Panel & Built-in Keypad */}
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            backgroundColor: 'var(--bg-surface)',
            borderLeft: '1px solid var(--border-subtle)'
          }}>
            {/* Header: Current Sale, Customer Selector, Retail/Wholesale & Order Mode */}
            <div style={{
              padding: '12px 16px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ fontSize: '14px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                    Current Sale
                  </h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px' }}>
                    <button
                      type="button"
                      onClick={() => setShowCustomerModal(true)}
                      style={{
                        background: 'var(--accent-soft)',
                        border: '1px solid var(--border-accent)',
                        borderRadius: '5px',
                        color: 'var(--accent-text)',
                        fontSize: '10px',
                        fontWeight: 700,
                        padding: '2px 8px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                    >
                      {selectedCustomer ? <><User size={11} /> {selectedCustomer.name}</> : '+ Customer / Khata'}
                    </button>
                    {selectedCustomer && (
                      <button
                        type="button"
                        onClick={() => setSelectedCustomer(null)}
                        style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: '11px', padding: 0, display: 'inline-flex', alignItems: 'center' }}
                        title="Clear Customer"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {hasDualPriceTiers && (
                    <button
                      type="button"
                      onClick={() => setPriceTier((t) => (t === 'RETAIL' ? 'WHOLESALE' : 'RETAIL'))}
                      style={{
                        fontSize: '10px',
                        fontWeight: 800,
                        padding: '3px 8px',
                        borderRadius: '5px',
                        border: '1px solid var(--border-subtle)',
                        backgroundColor: priceTier === 'WHOLESALE' ? 'rgba(245, 158, 11, 0.2)' : 'var(--bg-surface-elevated)',
                        color: priceTier === 'WHOLESALE' ? '#fbbf24' : 'var(--text-secondary)',
                        cursor: 'pointer'
                      }}
                      title="Toggle Retail vs Wholesale Price Tier"
                    >
                      {priceTier}
                    </button>
                  )}
                  <span className="mono" style={{ fontSize: '10px', padding: '2px 6px', borderRadius: '4px', backgroundColor: 'var(--bg-surface-elevated)', color: 'var(--text-secondary)' }}>
                    {shift?.registerId || 'REG-01'}
                  </span>
                </div>
              </div>

              {isRestaurantLicensed && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {/* Live Notification Strip for Tables where Waiter Generated Bill */}
                  {billingTablesQueue.length > 0 && !activeBillingTableMeta && (
                    <div style={{
                      padding: '7px 9px',
                      borderRadius: '7px',
                      backgroundColor: 'rgba(6, 182, 212, 0.14)',
                      border: '1px solid rgba(6, 182, 212, 0.45)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '5px'
                    }}>
                      <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--accent-cyan)', textTransform: 'uppercase' }}>
                        Waiter Generated Table Bill ({billingTablesQueue.length} Awaiting Payment):
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                        {billingTablesQueue.map((bt) => (
                          <button
                            key={bt.id}
                            type="button"
                            onClick={() => handleLoadBillingQueueTable(bt)}
                            style={{
                              padding: '4px 8px',
                              borderRadius: '6px',
                              backgroundColor: '#06b6d4',
                              border: 'none',
                              color: '#ffffff',
                              fontSize: '10px',
                              fontWeight: 800,
                              cursor: 'pointer'
                            }}
                          >
                            Pay {bt.tableNumber} ({Money.formatPKR(bt.currentSubtotalCents || 0)})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Active Dine-In Table Settlement Badge */}
                  {activeBillingTableMeta ? (
                    <div style={{
                      padding: '7px 10px',
                      borderRadius: '7px',
                      backgroundColor: 'rgba(16, 185, 129, 0.14)',
                      border: '1px solid rgba(16, 185, 129, 0.4)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px'
                    }}>
                      <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-emerald)' }}>
                        DINE-IN • {activeBillingTableMeta.tableNumber}
                        {activeBillingTableMeta.waiterName ? ` (Waiter: ${activeBillingTableMeta.waiterName})` : ''}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveBillingTableId(null);
                          setActiveBillingTableMeta(null);
                          setCartItems([]);
                          setOrderMode('TAKEAWAY');
                        }}
                        style={{ background: 'none', border: 'none', color: 'var(--accent-rose)', cursor: 'pointer', fontSize: '10px', fontWeight: 800 }}
                      >
                        Detach
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                      <button
                        type="button"
                        onClick={() => setOrderMode('TAKEAWAY')}
                        style={{
                          padding: '5px 6px',
                          fontSize: '10px',
                          fontWeight: 800,
                          borderRadius: '5px',
                          border: '1px solid var(--border-subtle)',
                          backgroundColor: orderMode === 'TAKEAWAY' ? '#6366f1' : 'var(--bg-surface-elevated)',
                          color: orderMode === 'TAKEAWAY' ? '#fff' : 'var(--text-secondary)',
                          cursor: 'pointer'
                        }}
                        title="Direct Takeaway via Cashier ID"
                      >
                        TAKEAWAY
                      </button>
                      <button
                        type="button"
                        onClick={() => setOrderMode('DELIVERY')}
                        style={{
                          padding: '5px 6px',
                          fontSize: '10px',
                          fontWeight: 800,
                          borderRadius: '5px',
                          border: '1px solid var(--border-subtle)',
                          backgroundColor: orderMode === 'DELIVERY' ? '#6366f1' : 'var(--bg-surface-elevated)',
                          color: orderMode === 'DELIVERY' ? '#fff' : 'var(--text-secondary)',
                          cursor: 'pointer'
                        }}
                      >
                        DELIVERY
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveNavTab('TABLES')}
                        style={{
                          padding: '5px 6px',
                          fontSize: '10px',
                          fontWeight: 800,
                          borderRadius: '5px',
                          border: '1px solid var(--border-subtle)',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          color: 'var(--accent-cyan)',
                          cursor: 'pointer'
                        }}
                        title="Open Floor Tables for Dine-In"
                      >
                        DINE-IN TABLES
                      </button>
                    </div>
                  )}
                  {orderMode === 'DELIVERY' && !activeBillingTableMeta && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: '4px' }}>
                      <input
                        type="text"
                        placeholder="Phone #"
                        className="form-input mono"
                        style={{ height: '26px', fontSize: '10px', padding: '2px 6px' }}
                        value={deliveryPhone}
                        onChange={(e) => setDeliveryPhone(e.target.value)}
                      />
                      <input
                        type="text"
                        placeholder="Delivery Address"
                        className="form-input"
                        style={{ height: '26px', fontSize: '10px', padding: '2px 6px' }}
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Cart Items List */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {cartCalculation.calculatedItems.length === 0 ? (
                <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '50px 10px' }}>
                  <ShoppingBag size={32} color="#334155" style={{ margin: '0 auto 10px auto' }} />
                  <div style={{ fontSize: '13px', fontWeight: 600 }}>Cart is empty</div>
                  <div style={{ fontSize: '11px', marginTop: '4px' }}>Scan barcode or select products from catalog</div>
                </div>
              ) : (
                cartCalculation.calculatedItems.map((item: any) => (
                  <div
                    key={item.id}
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '8px',
                      padding: '10px 12px'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '6px' }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '12px', color: 'var(--text-primary)', maxWidth: '280px' }}>
                          {item.name}
                        </div>
                        {(item.size || item.color || item.variantName) && (
                          <div style={{ fontSize: '10px', color: '#818cf8', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            {item.size && <span>Size: <strong>{item.size}</strong></span>}
                            {item.color && <span>• Color: <strong>{item.color}</strong></span>}
                            {item.sku && <span className="mono" style={{ color: 'var(--text-muted)' }}>• {item.sku}</span>}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.id)}
                        style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px' }}
                      >
                        <Trash2 size={13} color="#ef4444" />
                      </button>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      {/* Quantity Stepper */}
                      <div style={{ display: 'inline-flex', alignItems: 'center', backgroundColor: 'var(--bg-surface-elevated)', borderRadius: '6px', padding: '2px' }}>
                        <button
                          type="button"
                          onClick={() => handleUpdateQty(item.id, item.isWeighingScale ? -0.25 : -1)}
                          style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', padding: '2px 8px', fontWeight: 700 }}
                        >
                          -
                        </button>
                        <span className="mono" style={{ padding: '0 6px', fontWeight: 700, fontSize: '12px' }}>
                          {item.isWeighingScale
                            ? item.quantity < 1
                              ? `${Math.round(item.quantity * 1000)} g`
                              : `${item.quantity} kg`
                            : item.unit === 'KG'
                              ? `${item.quantity} × 1 kg`
                              : item.unit === '500G'
                                ? `${item.quantity} × 500 g`
                                : item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleUpdateQty(item.id, item.isWeighingScale ? 0.25 : 1)}
                          style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', padding: '2px 8px', fontWeight: 700 }}
                        >
                          +
                        </button>
                      </div>

                      <div style={{ textAlign: 'right' }}>
                        <span style={{ fontSize: '10px', color: 'var(--text-muted)', marginRight: '8px' }} className="mono">
                          @ {Money.formatPKR(item.unitPriceCents)}
                        </span>
                        <span className="mono" style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-primary)' }}>
                          {Money.formatPKR(item.netAmountCents)}
                        </span>
                      </div>
                    </div>

                    {/* Vertical Per-Line Metadata: Boutique Alteration Notes / Retail Serial & Warranty */}
                    {(isBoutiqueLicensed || (hasSerialTracking && item.serialTrackingEnabled) || (hasWarrantyCards && item.warrantyDays > 0)) && (
                      <div style={{ marginTop: '6px', display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                        {isBoutiqueLicensed && (
                          <input
                            type="text"
                            placeholder="Tailor / Alteration note (length, waist, sleeve)..."
                            className="form-input"
                            style={{ height: '24px', fontSize: '10px', padding: '2px 6px', flex: 1 }}
                            value={cartItems.find((ci) => ci.id === item.id)?.notes || ''}
                            onChange={(e) => handleUpdateLineMeta(item.id, { notes: e.target.value })}
                          />
                        )}
                        {hasSerialTracking && item.serialTrackingEnabled && (
                          <input
                            type="text"
                            placeholder="SN / IMEI #..."
                            className="form-input mono"
                            style={{ height: '24px', fontSize: '10px', padding: '2px 6px', flex: 1 }}
                            value={cartItems.find((ci) => ci.id === item.id)?.serialNumber || ''}
                            onChange={(e) => handleUpdateLineMeta(item.id, { serialNumber: e.target.value })}
                          />
                        )}
                        {hasWarrantyCards && item.warrantyDays > 0 && (
                          <span style={{ fontSize: '9px', color: 'var(--accent-emerald)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                            <ShieldCheck size={11} /> {item.warrantyDays}d Warranty
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {/* Pharmacy Rx Reference Banner if Cart Contains Prescription/Controlled Drugs */}
            {isPharmacyLicensed && cartItems.some((it) => it.requiresPrescription || it.isControlledMedicine) && (
              <div style={{ padding: '6px 16px', backgroundColor: 'rgba(239, 68, 68, 0.12)', borderTop: '1px solid rgba(239, 68, 68, 0.3)' }}>
                <input
                  type="text"
                  placeholder="Required: Doctor Name / Prescription Rx #..."
                  className="form-input"
                  style={{ height: '28px', fontSize: '11px' }}
                  value={rxReference}
                  onChange={(e) => setRxReference(e.target.value)}
                />
              </div>
            )}

            {/* Keypad Buffer Action Strip */}
            {keypadBuffer && (
              <div style={{
                padding: '6px 16px',
                backgroundColor: 'var(--accent-soft)',
                borderTop: '1px solid var(--border-accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '6px'
              }}>
                <span className="mono" style={{ fontSize: '13px', fontWeight: 800, color: 'var(--accent-text)' }}>{keypadBuffer}</span>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button type="button" className="btn-secondary" style={{ padding: '2px 7px', fontSize: '10px' }} onClick={handleApplyKeypadQty}>Set Qty</button>
                  {canApplyDiscount && (
                    <button type="button" className="btn-secondary" style={{ padding: '2px 7px', fontSize: '10px' }} onClick={handleApplyKeypadDiscount}>Disc %</button>
                  )}
                  <button type="button" className="btn-secondary" style={{ padding: '2px 7px', fontSize: '10px' }} onClick={handleLookupKeypadBarcode}>Code</button>
                  <button type="button" className="btn-secondary" style={{ padding: '2px 7px', fontSize: '10px', color: 'var(--accent-rose)' }} onClick={() => setKeypadBuffer('')}>CLR</button>
                </div>
              </div>
            )}

            {/* Totals & Grand Total Summary */}
            <div style={{ padding: '12px 18px', borderTop: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                <span>Subtotal</span>
                <span className="mono">{Money.formatPKR(cartCalculation.grossSubtotalCents)}</span>
              </div>
              {cartCalculation.totalDiscountCents > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--accent-emerald)', marginBottom: '4px' }}>
                  <span>Discount</span>
                  <span className="mono">- {Money.formatPKR(cartCalculation.totalDiscountCents)}</span>
                </div>
              )}
              {(cartCalculation.totalTaxCents > 0 || !(storeSettings?.receiptConfig?.hideZeroTax ?? true)) && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                  <span>
                    {storeSettings?.receiptConfig?.taxLabel || storeSettings?.defaultTaxName || 'Tax'}
                    {cartCalculation.totalInclusiveTaxCents > 0 && cartCalculation.totalExclusiveTaxCents === 0 ? ' (Incl.)' : ''}
                  </span>
                  <span className="mono">{Money.formatPKR(cartCalculation.totalTaxCents)}</span>
                </div>
              )}
              {storeSettings?.allowCashierToggleCharges && applicablePosCharges.length > 0 ? (
                applicablePosCharges.map((chg: any) => {
                  const isExcluded = excludedChargeIds.includes(chg.id);
                  const applied = cartCalculation.appliedCharges.find((ac) => ac.id === chg.id);
                  return (
                    <div key={chg.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', color: isExcluded ? 'var(--text-muted)' : 'var(--text-secondary)', marginBottom: '4px' }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={!isExcluded}
                          onChange={() =>
                            setExcludedChargeIds((prev) =>
                              prev.includes(chg.id) ? prev.filter((id) => id !== chg.id) : [...prev, chg.id]
                            )
                          }
                          style={{ margin: 0, cursor: 'pointer' }}
                        />
                        <span style={{ textDecoration: isExcluded ? 'line-through' : 'none' }}>{chg.name}</span>
                      </label>
                      <span className="mono">{isExcluded ? 'Rs. 0.00' : Money.formatPKR(applied?.amountCents || 0)}</span>
                    </div>
                  );
                })
              ) : (
                cartCalculation.appliedCharges.map((chg) => (
                  <div key={chg.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    <span>{chg.name}{chg.type === 'PERCENTAGE' ? ` (${chg.value}%)` : ''}</span>
                    <span className="mono">{Money.formatPKR(chg.amountCents)}</span>
                  </div>
                ))
              )}
              {cartCalculation.cashRoundingDifferenceCents !== 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                  <span>Rounding Adjustment</span>
                  <span className="mono">
                    {cartCalculation.cashRoundingDifferenceCents > 0 ? '+' : ''}
                    {Money.formatPKR(cartCalculation.cashRoundingDifferenceCents)}
                  </span>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: '13px', fontWeight: 800, textTransform: 'uppercase', color: 'var(--text-primary)' }}>
                  Total
                </span>
                <span className="mono" style={{ fontSize: '26px', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.5px' }}>
                  {Money.formatPKR(cartCalculation.payableCents)}
                </span>
              </div>
            </div>

            {/* Action Buttons (Discount / Hold / Void) */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', padding: '8px 18px', backgroundColor: 'var(--bg-surface)' }}>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '6px 0', fontSize: '10px', fontWeight: 700 }}
                disabled={cartItems.length === 0 || !canApplyDiscount}
                title={!canApplyDiscount ? 'Discount permission not granted to this operator role' : undefined}
                onClick={async () => {
                  if (!canApplyDiscount) return;
                  const pct = await requestInput('Apply Order Discount', 'Enter percentage discount (0–100%):', '5', 'number');
                  if (pct !== null && !isNaN(Number(pct)) && Number(pct) >= 0 && Number(pct) <= 100) {
                    setTransactionDiscountType(DiscountType.PERCENTAGE);
                    setTransactionDiscountValue(Number(pct));
                  }
                }}
              >
                DISCOUNT
              </button>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '6px 0', fontSize: '10px', fontWeight: 700 }}
                disabled={cartItems.length === 0}
                onClick={handleParkCart}
              >
                HOLD ORDER
              </button>
              <button
                type="button"
                className="btn-danger"
                style={{ padding: '6px 0', fontSize: '10px', fontWeight: 700 }}
                disabled={cartItems.length === 0}
                onClick={handleClearCart}
              >
                VOID SALE
              </button>
            </div>

            {/* Built-in Tactile Keypad & Big Glowing PAY Button */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: '3fr 1.2fr',
              gap: '6px',
              padding: '12px 18px',
              backgroundColor: 'var(--bg-surface)',
              borderTop: '1px solid var(--border-subtle)'
            }}>
              {/* 3x4 Numpad */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'BS'].map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleKeypadPress(key)}
                    style={{
                      height: '38px',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '6px',
                      color: 'var(--text-primary)',
                      fontSize: '14px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'all 0.1s ease'
                    }}
                  >
                    {key === 'BS' ? <Delete size={15} /> : key}
                  </button>
                ))}
              </div>

              {/* Huge Glowing PAY Button */}
              <button
                type="button"
                disabled={cartItems.length === 0}
                onClick={handleInitiateCheckout}
                style={{
                  height: '100%',
                  background: cartItems.length === 0 ? 'var(--bg-surface-elevated)' : 'linear-gradient(135deg, #6366f1, #4f46e5)',
                  border: 'none',
                  borderRadius: '8px',
                  color: cartItems.length === 0 ? 'var(--text-muted)' : '#ffffff',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  cursor: cartItems.length === 0 ? 'not-allowed' : 'pointer',
                  boxShadow: cartItems.length === 0 ? 'none' : '0 4px 18px rgba(99, 102, 241, 0.45)',
                  transition: 'all 0.15s ease'
                }}
              >
                <CreditCard size={22} />
                <span style={{ fontSize: '14px', fontWeight: 800, letterSpacing: '0.05em' }}>PAY</span>
              </button>
            </div>

          </div>
        </div>
        )}
      </div>

      {/* Modals */}
      {showDrawerModal && (
        <ShiftDrawerModal
          shift={shift}
          user={user}
          onClose={() => setShowDrawerModal(false)}
          onShiftClosed={(closed) => {
            setShowDrawerModal(false);
            onShiftClosed(closed);
          }}
        />
      )}

      {showCustomerModal && (
        <CustomerModal
          onSelectCustomer={(c) => setSelectedCustomer(c)}
          onClose={() => setShowCustomerModal(false)}
        />
      )}

      {selectedProductForVariants && (
        isPharmacyLicensed ||
        (Array.isArray(selectedProductForVariants.variants) &&
          selectedProductForVariants.variants.some((v: any) => v.dosageForm || v.strength || v.expiryDate)) ? (
          <PharmacyVariantModal
            product={selectedProductForVariants}
            onClose={() => setSelectedProductForVariants(null)}
            onAddToCart={handleAddVariantToCart}
          />
        ) : (
          <BoutiqueVariantModal
            product={selectedProductForVariants}
            onClose={() => setSelectedProductForVariants(null)}
            onAddToCart={handleAddVariantToCart}
          />
        )
      )}

      {weightPickerDialog && (
        <div className="modal-overlay" style={{ zIndex: 9650 }}>
          <div className="modal-content" style={{ maxWidth: '460px', width: '92vw' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Scale size={17} color="var(--accent-emerald)" />
                <div>
                  <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: 800 }}>
                    Select Weight / Portion — {weightPickerDialog.product.name}
                  </h3>
                  <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    Rate: {Money.formatPKR(weightPickerDialog.product.sellingPriceCents || 0)} per 1 kg • Available: {weightPickerDialog.product.currentStock ?? 0} kg
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const r = weightPickerDialog.resolve;
                  setWeightPickerDialog(null);
                  r(null);
                }}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={16} />
              </button>
            </div>

            <form
              className="modal-body"
              style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
              onSubmit={(e) => {
                e.preventDefault();
                const rawNum = Number(weightPickerDialog.inputValue);
                const pricePerKg = Money.toRupees(weightPickerDialog.product.sellingPriceCents || 0);
                let computedKg = 0;
                if (weightPickerDialog.mode === 'WEIGHT_KG') {
                  computedKg = rawNum;
                } else if (weightPickerDialog.mode === 'WEIGHT_G') {
                  computedKg = rawNum / 1000;
                } else if (weightPickerDialog.mode === 'AMOUNT_PKR' && pricePerKg > 0) {
                  computedKg = rawNum / pricePerKg;
                }
                if (!Number.isFinite(computedKg) || computedKg <= 0) return;
                const r = weightPickerDialog.resolve;
                setWeightPickerDialog(null);
                r(Number(computedKg.toFixed(3)));
              }}
            >
              <div>
                <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '6px' }}>
                  Quick Weight Presets (1-Click Add)
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '6px' }}>
                  {[
                    { label: '250 g', kg: 0.25 },
                    { label: '500 g', kg: 0.5 },
                    { label: '1 kg', kg: 1 },
                    { label: '2 kg', kg: 2 },
                    { label: '5 kg', kg: 5 }
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="btn-secondary"
                      style={{
                        padding: '8px 4px',
                        fontSize: '12px',
                        fontWeight: 800,
                        justifyContent: 'center',
                        borderColor: 'rgba(16, 185, 129, 0.35)',
                        color: 'var(--accent-emerald)'
                      }}
                      onClick={() => {
                        const r = weightPickerDialog.resolve;
                        setWeightPickerDialog(null);
                        r(preset.kg);
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                {[
                  { id: 'WEIGHT_KG', label: 'Custom kg' },
                  { id: 'WEIGHT_G', label: 'Custom Grams (g)' },
                  { id: 'AMOUNT_PKR', label: 'By Amount (PKR)' }
                ].map((m) => {
                  const active = weightPickerDialog.mode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        setWeightPickerDialog({
                          ...weightPickerDialog,
                          mode: m.id as any,
                          inputValue: m.id === 'WEIGHT_KG' ? '1' : m.id === 'WEIGHT_G' ? '500' : String(Math.round(Money.toRupees(weightPickerDialog.product.sellingPriceCents || 10000) / 2))
                        })
                      }
                      style={{
                        padding: '7px 8px',
                        borderRadius: '7px',
                        border: active ? '2px solid var(--accent-indigo)' : '1px solid var(--border-subtle)',
                        backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface-elevated)',
                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">
                  {weightPickerDialog.mode === 'WEIGHT_KG'
                    ? 'Enter Weight in Kilograms (kg)'
                    : weightPickerDialog.mode === 'WEIGHT_G'
                      ? 'Enter Weight in Grams (g)'
                      : 'Enter Customer Budget in PKR (Auto-calculates Weight)'}
                </label>
                <input
                  type="number"
                  min="0.001"
                  step="any"
                  className="form-input mono"
                  style={{ fontSize: '16px', fontWeight: 800 }}
                  value={weightPickerDialog.inputValue}
                  onChange={(e) => setWeightPickerDialog({ ...weightPickerDialog, inputValue: e.target.value })}
                  autoFocus
                  required
                />
              </div>

              {(() => {
                const rawNum = Number(weightPickerDialog.inputValue);
                const pricePerKg = Money.toRupees(weightPickerDialog.product.sellingPriceCents || 0);
                const previewKg =
                  weightPickerDialog.mode === 'WEIGHT_KG'
                    ? rawNum
                    : weightPickerDialog.mode === 'WEIGHT_G'
                      ? rawNum / 1000
                      : pricePerKg > 0
                        ? rawNum / pricePerKg
                        : 0;
                const safeKg = Number.isFinite(previewKg) && previewKg > 0 ? Number(previewKg.toFixed(3)) : 0;
                const lineCents = Math.round(safeKg * (weightPickerDialog.product.sellingPriceCents || 0));
                return (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      backgroundColor: 'var(--bg-inset)',
                      border: '1px solid var(--border-subtle)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '12px'
                    }}
                  >
                    <span>
                      Calculated Weight:{' '}
                      <strong className="mono" style={{ color: 'var(--accent-emerald)' }}>
                        {safeKg < 1 && safeKg > 0 ? `${Math.round(safeKg * 1000)} g (${safeKg} kg)` : `${safeKg} kg`}
                      </strong>
                    </span>
                    <span className="mono" style={{ fontWeight: 800, fontSize: '14px', color: 'var(--price-text)' }}>
                      {Money.formatPKR(lineCents)}
                    </span>
                  </div>
                );
              })()}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    const r = weightPickerDialog.resolve;
                    setWeightPickerDialog(null);
                    r(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn-primary" style={{ fontWeight: 700 }}>
                  Add to Bill
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showPaymentModal && (
        <PaymentModal
          payableCents={cartCalculation.payableCents}
          cartSummary={{
            subtotalCents: cartCalculation.grossSubtotalCents,
            discountCents: cartCalculation.totalDiscountCents,
            taxCents: cartCalculation.totalTaxCents,
            taxLabel: storeSettings?.receiptConfig?.taxLabel || storeSettings?.defaultTaxName || 'Tax',
            isInclusiveTax: cartCalculation.totalInclusiveTaxCents > 0 && cartCalculation.totalExclusiveTaxCents === 0,
            posChargesCents: cartCalculation.totalPosChargesCents,
            appliedCharges: cartCalculation.appliedCharges,
            roundingCents: cartCalculation.cashRoundingDifferenceCents,
            itemCount: cartCalculation.itemCount
          }}
          customer={selectedCustomer}
          isCustomerCreditLicensed={isCustomerCreditLicensed}
          onClose={() => setShowPaymentModal(false)}
          onProcessSale={handleProcessSale}
          isProcessing={isProcessingSale}
        />
      )}

      {showReceiptModal && completedSale && (
        <ReceiptModal
          sale={completedSale}
          storeSettings={storeSettings}
          licensePayload={licensePayload}
          changeDueCents={completedChangeDue}
          onClose={() => setShowReceiptModal(false)}
          onNewSale={() => {
            setShowReceiptModal(false);
            setCompletedSale(null);
            barcodeInputRef.current?.focus();
          }}
        />
      )}

      {showStoreMgmtModal && (
        <StoreManagementModal
          isOpen={showStoreMgmtModal}
          initialTab={storeMgmtInitialTab}
          currentUser={user}
          licensePayload={licensePayload}
          onClose={() => setShowStoreMgmtModal(false)}
          onReprintReceipt={async (sale) => {
            setShowStoreMgmtModal(false);
            const full = await POSBridge.sales.getDetails(sale.id).catch(() => null);
            const resolved = full || sale;
            setCompletedSale(resolved);
            setCompletedChangeDue(resolved.changeCents ?? resolved.change_cents ?? 0);
            setShowReceiptModal(true);
          }}
        />
      )}

      {posNotice && (
        <div
          style={{
            position: 'fixed',
            top: '16px',
            right: '20px',
            zIndex: 9500,
            padding: '10px 16px',
            borderRadius: '8px',
            backgroundColor: posNotice.type === 'error' ? '#ef4444' : posNotice.type === 'success' ? '#10b981' : '#3b82f6',
            color: '#fff',
            fontSize: '12px',
            fontWeight: 700,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
            display: 'flex',
            alignItems: 'center',
            gap: '10px'
          }}
        >
          <span>{posNotice.text}</span>
          <button
            type="button"
            onClick={() => setPosNotice(null)}
            style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontWeight: 800, display: 'inline-flex', alignItems: 'center' }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {posDialog && (
        <div className="modal-overlay" style={{ zIndex: 9600 }}>
          <div className="modal-content" style={{ maxWidth: '400px' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 800 }}>{posDialog.title}</h3>
              <button
                type="button"
                onClick={() => {
                  const r = posDialog.resolve;
                  const m = posDialog.mode;
                  setPosDialog(null);
                  r(m === 'confirm' ? false : null);
                }}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
              >
                <X size={15} />
              </button>
            </div>
            <form
              className="modal-body"
              onSubmit={(e) => {
                e.preventDefault();
                const r = posDialog.resolve;
                const val = posDialog.value;
                const m = posDialog.mode;
                setPosDialog(null);
                r(m === 'confirm' ? true : val);
              }}
            >
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: 0, marginBottom: '12px' }}>
                {posDialog.message}
              </p>
              {posDialog.mode === 'prompt' && (
                <input
                  type={posDialog.inputType || 'text'}
                  step="any"
                  className="form-input mono"
                  value={posDialog.value}
                  onChange={(e) => setPosDialog({ ...posDialog, value: e.target.value })}
                  autoFocus
                  required
                />
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    const r = posDialog.resolve;
                    const m = posDialog.mode;
                    setPosDialog(null);
                    r(m === 'confirm' ? false : null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className={posDialog.mode === 'confirm' ? 'btn-danger' : 'btn-primary'}>
                  Confirm
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

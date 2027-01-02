import React, { useState, useEffect, useMemo } from 'react';
import {
  FileText,
  Package,
  ArrowDownCircle,
  ArrowUpCircle,
  Cpu,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  MessageSquare,
  Calendar,
  CreditCard,
  Plus,
  Trash2,
  Search,
  Printer,
  CheckCircle2,
  XCircle,
  Sliders,
  Upload,
  RefreshCw,
  UserCheck,
  Send,
  Barcode,
  Layers,
  RotateCcw,
  Lock,
  Clock,
  X
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import {
  BUSINESS_TYPE_DISPLAY_LABELS,
  EntitlementService,
  resolveBusinessTypeFromFeatures
} from '../../services/entitlement.ts';
import { useBarcodeScannerGun } from '../../hooks/useBarcodeScannerGun.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import {
  DEFAULT_DEFAULTER_SETTINGS,
  DEFAULT_PAPER_INVOICE_CONFIG,
  PaymentMethod,
  buildWhatsAppWebUrl,
  type DefaulterAndReminderSettings,
  type PaperInvoiceTemplateConfig,
  type TradeSubverticalProfile
} from '../../../../../../packages/shared-types/src/index.ts';
import {
  PaperInvoicePreviewModal,
  buildSignedPaperInvoiceHtml,
  type PrintableCommercialDocData
} from './PaperInvoicePreviewModal.tsx';
import {
  WarrantyStickerPrintModal,
  type WarrantyStickerUnitItem
} from './WarrantyStickerPrintModal.tsx';

export type TradeSection =
  | 'INVOICING'
  | 'STOCK_IN'
  | 'STOCK_OUT'
  | 'INSTALLMENTS'
  | 'DEFAULTERS'
  | 'WHATSAPP'
  | 'INVOICE_DESIGNER'
  | 'SEAL_VERIFIER'
  | 'SETTINGS';

interface DraftInvoiceItem {
  key: string;
  productId: string;
  name: string;
  sku: string;
  unit: string;
  availableStock: number;
  quantity: number;
  unitPriceRupees: number;
  discountRupees: number;
  serialNumbersInput: string;
  warrantyDays: number;
  technicalNote: string;
}

const SUBVERTICAL_OPTIONS: Array<{ id: TradeSubverticalProfile; label: string; hint: string }> = [
  {
    id: 'SOLAR_SOLUTIONS',
    label: 'Solar Solutions & Inverters',
    hint: 'PV panels, hybrid inverters, lithium/tubular batteries, BOQ quotations & 5–25 yr warranties'
  },
  {
    id: 'ELECTRICAL_SANITARY',
    label: 'Electrical & Sanitary Supplies',
    hint: 'Cables, breakers, PPRC/uPVC pipes, fittings, contractor site challans & unused material returns'
  },
  {
    id: 'ELECTRONICS_APPLIANCES',
    label: 'Electronics & Home Appliances',
    hint: 'ACs, LED TVs, refrigerators, cash or monthly EMI installment contracts with guarantors'
  },
  {
    id: 'COMPUTER_LAPTOP',
    label: 'Computer & Laptop Shop',
    hint: 'Laptops, GPUs, custom PC builds, per-component serials & individual warranty periods'
  }
];

function computeNextMonthYmd(): string {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const TradeElectronicsHubTab: React.FC<{
  user: any;
  storeId?: string;
  licensePayload?: any;
  activeSection?: TradeSection;
}> = ({ user, storeId, licensePayload, activeSection = 'INVOICING' }) => {
  const activeStoreId = storeId || user?.storeId;
  const roleUp = String(user?.role || '').toUpperCase();
  const isSalesmanOnly = roleUp === 'SALES_EXEC';
  const canFinalizePayment = !isSalesmanOnly;
  const isAdminUser = EntitlementService.isAdminRole(user);
  const canViewCostPrice = EntitlementService.canViewCostPrice(user);
  const lockedBusinessType = resolveBusinessTypeFromFeatures(
    licensePayload?.features || [],
    licensePayload?.business_type
  );
  const lockedBusinessTypeLabel = BUSINESS_TYPE_DISPLAY_LABELS[lockedBusinessType] || lockedBusinessType;

  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [draftSalesQueue, setDraftSalesQueue] = useState<any[]>([]);
  const [activeDraftToFinalize, setActiveDraftToFinalize] = useState<any | null>(null);
  const [unitScanQuery, setUnitScanQuery] = useState('');
  const [stockInitialStatus, setStockInitialStatus] = useState<'IN_STOCK' | 'ON_DISPLAY'>('IN_STOCK');
  const [autoGenerateUnitBarcodes, setAutoGenerateUnitBarcodes] = useState(true);

  // Master data
  const [products, setProducts] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [tradeConfig, setTradeConfig] = useState<{
    storeName: string;
    storePhone: string;
    storeAddress: string;
    storeCity: string;
    tradeSubvertical: TradeSubverticalProfile;
    paperInvoiceConfig: PaperInvoiceTemplateConfig;
    defaulterSettings: DefaulterAndReminderSettings;
    signingKeyInfo?: { keyId: string; publicKeyRawBase64Url: string; authorityCertified: boolean };
  }>({
    storeName: 'Authorized Commercial Dealer',
    storePhone: '',
    storeAddress: '',
    storeCity: 'Lahore',
    tradeSubvertical: 'SOLAR_SOLUTIONS',
    paperInvoiceConfig: DEFAULT_PAPER_INVOICE_CONFIG,
    defaulterSettings: DEFAULT_DEFAULTER_SETTINGS
  });

  const [contracts, setContracts] = useState<any[]>([]);
  const [documents, setDocuments] = useState<any[]>([]);
  const [serials, setSerials] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [defaultersPayload, setDefaultersPayload] = useState<any>({
    summary: {},
    defaulters: [],
    overdueList: [],
    whatsappQueue: []
  });

  // Preview modal
  const [previewDoc, setPreviewDoc] = useState<PrintableCommercialDocData | null>(null);

  // --------------------------------------------------------------------------
  // Sub-Tab 1: Commercial Invoice / Quotation / Challan Builder State
  // --------------------------------------------------------------------------
  const [docMode, setDocMode] = useState<'INVOICE' | 'QUOTATION' | 'DELIVERY_CHALLAN'>('INVOICE');
  const [productSearch, setProductSearch] = useState('');
  const [draftItems, setDraftItems] = useState<DraftInvoiceItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custCnic, setCustCnic] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [projectTitle, setProjectTitle] = useState('');
  const [invoiceNotes, setInvoiceNotes] = useState('');
  const [txDiscountRupees, setTxDiscountRupees] = useState<number>(0);

  const [paymentMode, setPaymentMode] = useState<'FULL_PAYMENT' | 'INSTALLMENT_PLAN' | 'CREDIT_KHATA'>('FULL_PAYMENT');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(PaymentMethod.CASH);
  const [paymentRef, setPaymentRef] = useState('');
  const [paidNowRupees, setPaidNowRupees] = useState<number>(0);
  const [allowDefaulterOverride, setAllowDefaulterOverride] = useState(false);

  // Installment (EMI) plan inputs
  const [emiDownPaymentRupees, setEmiDownPaymentRupees] = useState<number>(0);
  const [emiMarkupPct, setEmiMarkupPct] = useState<number>(10);
  const [emiTenureCount, setEmiTenureCount] = useState<number>(6);
  const [emiFrequency, setEmiFrequency] = useState<'MONTHLY' | 'BIWEEKLY' | 'WEEKLY'>('MONTHLY');
  const [emiFirstDueDate, setEmiFirstDueDate] = useState<string>(computeNextMonthYmd);
  const [g1Name, setG1Name] = useState('');
  const [g1Phone, setG1Phone] = useState('');
  const [g1Cnic, setG1Cnic] = useState('');
  const [g1Relation, setG1Relation] = useState('');
  const [g2Name, setG2Name] = useState('');
  const [g2Phone, setG2Phone] = useState('');
  const [g2Cnic, setG2Cnic] = useState('');
  const [isSubmittingDoc, setIsSubmittingDoc] = useState(false);

  // --------------------------------------------------------------------------
  // Sub-Tab 2: Stock In / Stock Out & Site Dispatch State
  // --------------------------------------------------------------------------
  const [stockDirection, setStockDirection] = useState<'STOCK_IN' | 'STOCK_OUT'>('STOCK_IN');
  const [stockProductId, setStockProductId] = useState('');
  const [stockQty, setStockQty] = useState<number>(1);
  const [stockCostRupees, setStockCostRupees] = useState<number>(0);
  const [stockSellRupees, setStockSellRupees] = useState<number>(0);
  const [stockSupplier, setStockSupplier] = useState('');
  const [stockRefNo, setStockRefNo] = useState('');
  const [stockSerialsText, setStockSerialsText] = useState('');
  const [stockWarrantyDays, setStockWarrantyDays] = useState<number>(365);
  const [stockOutMode, setStockOutMode] = useState<'PROJECT_DISPATCH' | 'SITE_RETURN_IN' | 'RMA_WARRANTY_SWAP' | 'DAMAGE_WRITE_OFF'>('PROJECT_DISPATCH');
  const [stockOutParty, setStockOutParty] = useState('');
  const [stockOutPhone, setStockOutPhone] = useState('');
  const [stockOutProject, setStockOutProject] = useState('');
  const [stockRmaDefectiveSn, setStockRmaDefectiveSn] = useState('');
  const [stockNotes, setStockNotes] = useState('');

  // --------------------------------------------------------------------------
  // Sub-Tab 3: Serials & Warranty Filter
  // --------------------------------------------------------------------------
  const [serialSearch, setSerialSearch] = useState('');
  const [serialStatusFilter, setSerialStatusFilter] = useState('ALL');

  // --------------------------------------------------------------------------
  // Sub-Tab 4: Installment Contracts & Collection Modal
  // --------------------------------------------------------------------------
  const [contractFilter, setContractFilter] = useState<'ALL' | 'ACTIVE' | 'OVERDUE' | 'DEFAULTER' | 'COMPLETED'>('ALL');
  const [contractSearch, setContractSearch] = useState('');
  const [collectingContract, setCollectingContract] = useState<any | null>(null);
  const [collectAmountRupees, setCollectAmountRupees] = useState<number>(0);
  const [collectMethod, setCollectMethod] = useState<string>('CASH');
  const [collectRef, setCollectRef] = useState('');
  const [collectNotes, setCollectNotes] = useState('');

  // --------------------------------------------------------------------------
  // Sub-Tab 5: Defaulters Recovery Notes Modal & Rules Editor
  // --------------------------------------------------------------------------
  const [editingRecoveryContract, setEditingRecoveryContract] = useState<any | null>(null);
  const [recoveryNoteInput, setRecoveryNoteInput] = useState('');
  const [promisedDateInput, setPromisedDateInput] = useState('');
  const [blacklistToggle, setBlacklistToggle] = useState(false);
  const [showDefaulterRulesPanel, setShowDefaulterRulesPanel] = useState(false);

  // --------------------------------------------------------------------------
  // Sub-Tab 6: A4 Paper Designer, Anti-Forgery Verifier & Admin Refund Panel
  // --------------------------------------------------------------------------
  const [verifyQuery, setVerifyQuery] = useState('');
  const [verifyResult, setVerifyResult] = useState<any | null>(null);
  const [isSavingConfig, setIsSavingConfig] = useState(false);

  // Admin Refund & Return state inside Seal Verification
  const [showSealRefundPanel, setShowSealRefundPanel] = useState(false);
  const [refundSelectionMap, setRefundSelectionMap] = useState<
    Record<
      string,
      {
        selected: boolean;
        quantity: number;
        disposition: 'ON_DISPLAY' | 'IN_STOCK' | 'UNDER_REPAIR' | 'RETURNED';
      }
    >
  >({});
  const [sealRefundMethod, setSealRefundMethod] = useState<'CASH' | 'BANK_TRANSFER' | 'RAAST' | 'STORE_CREDIT'>('CASH');
  const [sealRefundReason, setSealRefundReason] = useState('');
  const [sealRefundCustomAmountRupees, setSealRefundCustomAmountRupees] = useState<string>('');
  const [sealNoWarrantyOverride, setSealNoWarrantyOverride] = useState(false);
  const [sealDeviceScanInput, setSealDeviceScanInput] = useState('');
  const [verifiedDeviceUnitsOnSale, setVerifiedDeviceUnitsOnSale] = useState<
    Array<{
      unitId: string;
      saleItemId?: string;
      productName: string;
      unitCode: string | null;
      unitBarcode: string | null;
      serialNumber: string;
      scannedCode: string;
    }>
  >([]);
  const [deviceCheckBanner, setDeviceCheckBanner] = useState<{
    matched: boolean;
    verdict: string;
    message: string;
  } | null>(null);
  const [sealMissingStickerOverride, setSealMissingStickerOverride] = useState(false);
  const [sealManualChassisSerialNote, setSealManualChassisSerialNote] = useState('');
  const [sealStickerModalUnits, setSealStickerModalUnits] = useState<WarrantyStickerUnitItem[]>([]);
  const [isSubmittingSealRefund, setIsSubmittingSealRefund] = useState(false);

  const initializeRefundPanelFromOutcome = (outcome: any) => {
    setShowSealRefundPanel(false);
    setSealRefundReason('');
    setSealRefundCustomAmountRupees('');
    setSealNoWarrantyOverride(false);
    setSealDeviceScanInput('');
    setSealMissingStickerOverride(false);
    setSealManualChassisSerialNote('');

    // If the user verified directly by scanning the physical laptop warranty sticker (`27...`),
    // automatically mark that exact physical unit as verified in hand!
    if (outcome?.matchedByDeviceUnit && outcome.matchedByDeviceUnit.status === 'SOLD') {
      const mu = outcome.matchedByDeviceUnit;
      setVerifiedDeviceUnitsOnSale([
        {
          unitId: mu.unitId,
          productName: 'Scanned Device Unit',
          unitCode: mu.unitCode,
          unitBarcode: mu.unitBarcode,
          serialNumber: mu.serialNumber,
          scannedCode: mu.unitBarcode || mu.unitCode || mu.serialNumber
        }
      ]);
      setDeviceCheckBanner({
        matched: true,
        verdict: 'EXACT_DEVICE_MATCH',
        message: `VERIFIED SAME DEVICE: Invoice loaded directly from physical device sticker ${mu.unitBarcode || mu.unitCode} (S/N: ${mu.serialNumber}).`
      });
    } else {
      setVerifiedDeviceUnitsOnSale([]);
      setDeviceCheckBanner(null);
    }

    const items: any[] = outcome?.dossier?.items || [];
    const nextMap: Record<
      string,
      {
        selected: boolean;
        quantity: number;
        disposition: 'ON_DISPLAY' | 'IN_STOCK' | 'UNDER_REPAIR' | 'RETURNED';
      }
    > = {};
    for (const it of items) {
      const rem = Number(it.remainingRefundableQty || 0);
      nextMap[it.saleItemId] = {
        selected: rem > 0,
        quantity: rem > 0 ? rem : 0,
        disposition: 'IN_STOCK'
      };
    }
    setRefundSelectionMap(nextMap);
  };

  const handleScanPhysicalDeviceForVerification = async (rawDeviceCode: string, targetSaleId?: string) => {
    const clean = String(rawDeviceCode || '').trim();
    const saleId = targetSaleId || verifyResult?.dossier?.saleId;
    if (!clean || !saleId) return;
    setSealDeviceScanInput('');
    const check = await POSBridge.trade.verifyDeviceOnSale({
      saleId,
      scannedCode: clean,
      storeId: activeStoreId
    });
    setDeviceCheckBanner({
      matched: Boolean(check?.matched),
      verdict: check?.verdict || 'UNKNOWN_STICKER_OR_SERIAL',
      message: check?.message || 'Device verification failed.'
    });
    if (check?.matched && check.unit) {
      const u = check.unit;
      setVerifiedDeviceUnitsOnSale((prev) => {
        if (prev.some((x) => x.unitId === u.unitId)) return prev;
        return [
          ...prev,
          {
            unitId: u.unitId,
            saleItemId: u.saleItemId,
            productName: u.productName,
            unitCode: u.unitCode,
            unitBarcode: u.unitBarcode,
            serialNumber: u.serialNumber,
            scannedCode: clean
          }
        ];
      });
    }
  };

  const showToast = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 5000);
  };

  const loadAllTradeData = async () => {
    const [cfg, prods, custs, ctrs, docs, sers, movs, dq] = await Promise.all([
      POSBridge.trade.getConfig(activeStoreId).catch(() => null),
      POSBridge.products.listAll({ storeId: activeStoreId, limit: 500 }).catch(() => []),
      POSBridge.customers.listAll('', activeStoreId).catch(() => []),
      POSBridge.trade.listContracts({ storeId: activeStoreId, status: contractFilter, search: contractSearch }).catch(() => []),
      POSBridge.trade.listDocuments({ storeId: activeStoreId }).catch(() => []),
      POSBridge.trade.listSerials({ storeId: activeStoreId, status: serialStatusFilter, search: serialSearch, hideCostPrice: !canViewCostPrice }).catch(() => []),
      POSBridge.inventory.getMovementLedger(undefined, 40, activeStoreId).catch(() => []),
      POSBridge.trade.getDefaultersQueue(activeStoreId).catch(() => ({ summary: {}, defaulters: [], overdueList: [], whatsappQueue: [] }))
    ]);
    const drafts = await POSBridge.trade.listDraftSales({ storeId: activeStoreId, status: 'ALL' }).catch(() => []);
    setDraftSalesQueue(Array.isArray(drafts) ? drafts : []);
    if (cfg) setTradeConfig(cfg);
    setProducts(prods || []);
    if (prods && prods.length > 0 && !stockProductId) {
      setStockProductId(prods[0].id);
      setStockCostRupees(Money.toRupees(prods[0].costPriceCents || 0));
      setStockSellRupees(Money.toRupees(prods[0].sellingPriceCents || 0));
      setStockWarrantyDays(prods[0].warrantyDays || 365);
    }
    setCustomers(custs || []);
    setContracts(ctrs || []);
    setDocuments(docs || []);
    setSerials(sers || []);
    setMovements(movs || []);
    if (dq) setDefaultersPayload(dq);
  };

  useEffect(() => {
    loadAllTradeData();
    window.addEventListener('billmate:sync-replicated', loadAllTradeData);
    window.addEventListener('billmate:products-updated', loadAllTradeData);
    return () => {
      window.removeEventListener('billmate:sync-replicated', loadAllTradeData);
      window.removeEventListener('billmate:products-updated', loadAllTradeData);
    };
  }, [activeStoreId, contractFilter, contractSearch, serialStatusFilter, serialSearch]);

  // Invoice live math
  const invoiceTotals = useMemo(() => {
    const subtotalCents = draftItems.reduce(
      (sum, it) => sum + Math.round(it.quantity * Money.toCents(it.unitPriceRupees)),
      0
    );
    const lineDiscountsCents = draftItems.reduce((sum, it) => sum + Money.toCents(it.discountRupees || 0), 0);
    const txDiscCents = Money.toCents(txDiscountRupees || 0);
    const totalDiscountCents = lineDiscountsCents + txDiscCents;
    const cashNetCents = Math.max(0, subtotalCents - totalDiscountCents);

    let markupCents = 0;
    let downPaymentCents = 0;
    let financedCents = 0;
    let perInstallmentCents = 0;

    if (docMode === 'INVOICE' && paymentMode === 'INSTALLMENT_PLAN') {
      downPaymentCents = Math.min(cashNetCents, Math.max(0, Money.toCents(emiDownPaymentRupees || 0)));
      const principalBeforeMarkup = Math.max(0, cashNetCents - downPaymentCents);
      markupCents = Math.round((principalBeforeMarkup * Math.max(0, Number(emiMarkupPct || 0))) / 100);
      financedCents = principalBeforeMarkup + markupCents;
      const tenure = Math.max(1, Number(emiTenureCount || 1));
      perInstallmentCents = Math.round(financedCents / tenure);
    }

    const grandTotalCents = cashNetCents + markupCents;
    return {
      subtotalCents,
      totalDiscountCents,
      cashNetCents,
      markupCents,
      grandTotalCents,
      downPaymentCents,
      financedCents,
      perInstallmentCents
    };
  }, [draftItems, txDiscountRupees, docMode, paymentMode, emiDownPaymentRupees, emiMarkupPct, emiTenureCount]);

  const handleScanUnitIntoCart = async (rawCode: string) => {
    const code = String(rawCode || '').trim();
    if (!code) return;
    setUnitScanQuery('');
    const unit = await POSBridge.trade.lookupUnit(code, activeStoreId, { hideCostPrice: !canViewCostPrice });
    if (!unit) {
      showToast('error', `No serialized unit found for "${code}".`);
      return;
    }
    if (unit.alreadySold || unit.status === 'SOLD') {
      showToast(
        'error',
        `DOUBLE-SELL BLOCKED: "${unit.productName}" (S/N: ${unit.serialNumber}) was ALREADY SOLD${unit.soldAt ? ` on ${new Date(unit.soldAt).toLocaleDateString('en-PK')}` : ''}${unit.customerName ? ` to ${unit.customerName}` : ''}.`
      );
      return;
    }
    if (unit.status === 'RESERVED') {
      showToast('error', `Unit ${unit.unitCode || unit.serialNumber} is already RESERVED in another pending draft sale.`);
      return;
    }
    if (isSalesmanOnly && unit.status !== 'ON_DISPLAY') {
      showToast('error', `Unit ${unit.unitCode || unit.serialNumber} is currently "${unit.status}" (not On Display). Ask Admin/Storekeeper to put it On Display first.`);
      return;
    }
    if (draftItems.some((it) => it.serialNumbersInput.includes(unit.serialNumber))) {
      showToast('error', `Unit S/N "${unit.serialNumber}" is already in this bill.`);
      return;
    }
    setDraftItems((prev) => [
      ...prev,
      {
        key: `di_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        productId: unit.productId,
        name: unit.productName,
        sku: unit.sku || unit.unitCode || '',
        unit: 'PIECE',
        availableStock: 1,
        quantity: 1,
        unitPriceRupees: Money.toRupees(unit.sellingPriceCents || 0),
        discountRupees: 0,
        serialNumbersInput: unit.serialNumber,
        warrantyDays: unit.warrantyDays || 365,
        technicalNote: [unit.technical_specs, unit.unitCode ? `Unit ${unit.unitCode}` : ''].filter(Boolean).join(' • ')
      }
    ]);
    showToast('success', `Added ${unit.productName} (Code: ${unit.unitCode || unit.serialNumber}) to counter bill.`);
  };

  const handleLoadDraftForCashier = (draft: any) => {
    setActiveDraftToFinalize(draft);
    setDocMode('INVOICE');
    setCustName(draft.customerName || '');
    setCustPhone(draft.customerPhone || '');
    setCustCnic(draft.customerCnic || '');
    setCustAddress(draft.customerAddress || '');
    setSelectedCustomerId(draft.customerId || '');
    setInvoiceNotes(draft.notes || '');
    setTxDiscountRupees(Money.toRupees(draft.discountCents || 0));
    setDraftItems(
      (draft.items || []).map((it: any, idx: number) => ({
        key: `drf_${draft.id}_${idx}`,
        productId: it.productId,
        name: it.productName || it.name || 'Item',
        sku: it.sku || '',
        unit: it.unit || 'PIECE',
        availableStock: 99,
        quantity: Number(it.quantity || 1),
        unitPriceRupees: Money.toRupees(it.unitPriceCents || 0),
        discountRupees: Money.toRupees(it.discountCents || 0),
        serialNumbersInput: Array.isArray(it.serialNumbers) ? it.serialNumbers.join(', ') : '',
        warrantyDays: Number(it.warrantyDays || 0),
        technicalNote: it.technicalNote || ''
      }))
    );
    showToast('success', `Loaded Draft ${draft.draftNumber} from Salesman ${draft.salesmanName}. Collect payment and finalize invoice.`);
  };

  const handleCancelDraftSale = async (draft: any) => {
    const res = await POSBridge.trade.cancelDraftSale(draft.id, activeStoreId);
    if (res?.success) {
      if (activeDraftToFinalize?.id === draft.id) {
        setActiveDraftToFinalize(null);
        setDraftItems([]);
      }
      showToast('success', `Draft ${draft.draftNumber} cancelled and reserved units returned to On Display.`);
      await loadAllTradeData();
    } else {
      showToast('error', res?.error || 'Could not cancel draft.');
    }
  };

  const handleSubmitSalesmanDraft = async () => {
    if (draftItems.length === 0) {
      showToast('error', 'Add at least one On-Display product or scan a unit barcode first.');
      return;
    }
    setIsSubmittingDoc(true);
    try {
      const res = await POSBridge.trade.createDraftSale({
        storeId: activeStoreId,
        customerId: selectedCustomerId || undefined,
        customerName: custName.trim() || 'Walk-in Customer',
        customerPhone: custPhone.trim() || undefined,
        customerCnic: custCnic.trim() || undefined,
        customerAddress: custAddress.trim() || undefined,
        salesmanId: user?.id,
        salesmanName: user?.fullName || user?.username || 'Salesman',
        discountCents: Money.toCents(txDiscountRupees || 0),
        paymentIntent: paymentMode === 'INSTALLMENT_PLAN' ? 'INSTALLMENT' : paymentMode === 'CREDIT_KHATA' ? 'CREDIT' : 'CASH',
        notes: invoiceNotes.trim() || undefined,
        items: draftItems.map((it) => ({
          productId: it.productId,
          name: it.name,
          sku: it.sku,
          unit: it.unit,
          quantity: Number(it.quantity || 1),
          unitPriceCents: Money.toCents(it.unitPriceRupees),
          discountCents: Money.toCents(it.discountRupees || 0),
          serialNumbers: it.serialNumbersInput
            .split(/[\n,;]+/)
            .map((s) => s.trim())
            .filter(Boolean),
          warrantyDays: it.warrantyDays,
          technicalNote: it.technicalNote.trim() || undefined
        }))
      });
      if (!res?.success) {
        showToast('error', res?.error || 'Could not create draft sale.');
        return;
      }
      setDraftItems([]);
      setTxDiscountRupees(0);
      setInvoiceNotes('');
      showToast('success', `Draft ${res.data.draftNumber} sent to Cashier Counter! Customer can now pay at the cashier desk.`);
      await loadAllTradeData();
    } finally {
      setIsSubmittingDoc(false);
    }
  };

  // Global scanner gun support on Seal Verifier & Counter Invoicing
  useBarcodeScannerGun({
    enabled:
      (activeSection === 'SEAL_VERIFIER' || activeSection === 'INVOICING') &&
      !previewDoc &&
      !collectingContract &&
      !editingRecoveryContract &&
      sealStickerModalUnits.length === 0,
    onScan: async (scannedCode) => {
      if (activeSection === 'SEAL_VERIFIER') {
        const clean = String(scannedCode || '').trim();
        const looksLikeInvoiceOrSeal =
          clean.includes('BMV1.') ||
          /^SIG-/i.test(clean) ||
          /^(INV|QTN|DC|RCP|EMI)-/i.test(clean);

        // If an authentic invoice is already open AND the scanned code is a physical device barcode/serial
        // (not a new SIG-... / INV-... / BMV1 QR), verify whether the physical laptop matches this open invoice!
        if (verifyResult?.dossier?.saleId && !looksLikeInvoiceOrSeal) {
          await handleScanPhysicalDeviceForVerification(clean, verifyResult.dossier.saleId);
          return;
        }

        setVerifyQuery(clean);
        const outcome = await POSBridge.trade.verifyInvoice(clean, activeStoreId);
        setVerifyResult(outcome);
        initializeRefundPanelFromOutcome(outcome);
      } else if (activeSection === 'INVOICING') {
        await handleScanUnitIntoCart(scannedCode);
      }
    }
  });

  const handleAddProductToDraft = (prod: any) => {
    setDraftItems((prev) => {
      // Automatically pre-pick the next available ON_DISPLAY (or IN_STOCK for Admin/Cashier) physical unit
      // so clicking a laptop chip binds an exact scannable warranty unit right away!
      const alreadyInCartSerials = new Set(
        prev
          .flatMap((row) => row.serialNumbersInput.split(/[\n,;]+/))
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      );
      const candidateUnit = serials.find(
        (u) =>
          (u.productId === prod.id || u.product_id === prod.id) &&
          (isSalesmanOnly ? u.status === 'ON_DISPLAY' : u.status === 'ON_DISPLAY' || u.status === 'IN_STOCK') &&
          !alreadyInCartSerials.has(String(u.serialNumber || u.serial_number || '').toUpperCase())
      );

      if (!candidateUnit) {
        const idx = prev.findIndex((x) => x.productId === prod.id && !prod.serialTrackingEnabled);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + 1 };
          return copy;
        }
      }

      const chosenSn = candidateUnit ? String(candidateUnit.serialNumber || candidateUnit.serial_number || '') : '';
      const chosenCode = candidateUnit ? String(candidateUnit.unitCode || candidateUnit.unit_code || '') : '';

      return [
        ...prev,
        {
          key: `di_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          productId: prod.id,
          name: prod.name,
          sku: prod.sku,
          unit: prod.unit || 'PIECE',
          availableStock: prod.currentStock ?? 0,
          quantity: 1,
          unitPriceRupees: Money.toRupees(prod.sellingPriceCents || 0),
          discountRupees: 0,
          serialNumbersInput: chosenSn,
          warrantyDays: candidateUnit?.warrantyDays ?? prod.warrantyDays ?? 0,
          technicalNote: [prod.technicalSpecs || prod.description || '', chosenCode ? `Unit ${chosenCode}` : '']
            .filter(Boolean)
            .join(' • ')
        }
      ];
    });
  };

  const handleSelectExistingCustomer = (cid: string) => {
    setSelectedCustomerId(cid);
    const found = customers.find((c) => c.id === cid);
    if (found) {
      setCustName(found.name || '');
      setCustPhone(found.phone || '');
      setCustCnic(found.cnic || '');
      setCustAddress(found.address || '');
    }
  };

  const handleFinalizeCommercialDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (draftItems.length === 0) {
      showToast('error', 'Please add at least one product to the document.');
      return;
    }

    if ((docMode !== 'INVOICE' || paymentMode !== 'FULL_PAYMENT') && !custName.trim()) {
      showToast('error', 'Customer Name & WhatsApp Phone are required for Quotations, Challans, Credit, and Installment Plans.');
      return;
    }

    setIsSubmittingDoc(true);
    try {
      if (docMode === 'QUOTATION' || docMode === 'DELIVERY_CHALLAN') {
        const res = await POSBridge.trade.createDocument({
          storeId: activeStoreId,
          userId: user?.id,
          userName: user?.fullName,
          docType: docMode,
          customerId: selectedCustomerId || undefined,
          customerName: custName.trim() || 'Valued Client',
          customerPhone: custPhone.trim() || undefined,
          customerCnic: custCnic.trim() || undefined,
          customerAddress: custAddress.trim() || undefined,
          projectTitle: projectTitle.trim() || undefined,
          discountCents: invoiceTotals.totalDiscountCents,
          notes: invoiceNotes.trim() || undefined,
          items: draftItems.map((it) => ({
            productId: it.productId,
            sku: it.sku,
            name: it.name,
            unit: it.unit,
            quantity: it.quantity,
            unitPriceCents: Money.toCents(it.unitPriceRupees),
            serialNumber: it.serialNumbersInput.trim() || undefined,
            warrantyDays: it.warrantyDays,
            technicalSpecs: it.technicalNote.trim() || undefined
          }))
        });

        if (!res?.success) {
          showToast('error', res?.error || 'Could not create document.');
          return;
        }
        const doc = res.data.document;
        setPreviewDoc({
          docTitle: docMode === 'QUOTATION' ? 'QUOTATION / BOQ ESTIMATE' : 'SITE DELIVERY CHALLAN / GATE PASS',
          docNumber: doc.docNumber,
          issuedAt: doc.createdAt,
          validUntil: docMode === 'QUOTATION' ? doc.validUntil : undefined,
          projectTitle: doc.projectTitle,
          isDeliveryChallanOnly: docMode === 'DELIVERY_CHALLAN',
          customerName: doc.customerName,
          customerPhone: doc.customerPhone,
          customerCnic: doc.customerCnic,
          customerAddress: doc.customerAddress,
          items: doc.items,
          subtotalCents: doc.subtotalCents,
          discountCents: doc.discountCents,
          taxCents: doc.taxCents,
          totalCents: doc.totalCents,
          paidCents: 0,
          balanceDueCents: docMode === 'QUOTATION' ? doc.totalCents : 0,
          notes: doc.notes,
          signatureSeal: res.data.signatureSeal
        });
        setDraftItems([]);
        showToast('success', `${doc.docNumber} signed with Ed25519 seal ${res.data.signatureSeal.sealCode}.`);
        await loadAllTradeData();
        return;
      }

      // Commercial Invoice (Full Payment / Installment Contract / Credit Khata)
      // Salesman creates a Draft Sale for the Cashier to collect payment and finalize
      if (isSalesmanOnly && docMode === 'INVOICE') {
        await handleSubmitSalesmanDraft();
        return;
      }

      // Cashier finalizing a Salesman's pending Draft Sale
      if (activeDraftToFinalize && docMode === 'INVOICE') {
        const finRes = await POSBridge.trade.finalizeDraftSale({
          draftId: activeDraftToFinalize.id,
          storeId: activeStoreId,
          cashierId: user?.id,
          cashierName: user?.fullName || user?.username || 'Cashier',
          paymentMode,
          paymentMethod,
          paymentReference: paymentRef.trim() || undefined,
          paidNowCents: paymentMode === 'CREDIT_KHATA' ? Money.toCents(paidNowRupees || 0) : undefined,
          discountCents: Money.toCents(txDiscountRupees || 0),
          notes: invoiceNotes.trim() || undefined,
          installmentPlan:
            paymentMode === 'INSTALLMENT_PLAN'
              ? {
                  downPaymentCents: Money.toCents(emiDownPaymentRupees || 0),
                  markupPct: Number(emiMarkupPct || 0),
                  tenureCount: Number(emiTenureCount || 6),
                  frequency: emiFrequency,
                  firstDueDate: emiFirstDueDate,
                  guarantor1: g1Name.trim()
                    ? { name: g1Name.trim(), phone: g1Phone.trim(), cnic: g1Cnic.trim(), relation: g1Relation.trim() }
                    : undefined,
                  guarantor2: g2Name.trim()
                    ? { name: g2Name.trim(), phone: g2Phone.trim(), cnic: g2Cnic.trim(), relation: '' }
                    : undefined
                }
              : undefined
        });

        if (!finRes?.success) {
          showToast('error', finRes?.error || 'Could not finalize draft sale.');
          return;
        }

        const { sale, installmentContract, signatureSeal, warrantyStickers } = finRes.data;
        const paidActual =
          paymentMode === 'FULL_PAYMENT'
            ? sale.totalCents
            : paymentMode === 'INSTALLMENT_PLAN'
              ? installmentContract?.downPaymentCents || 0
              : Money.toCents(paidNowRupees || 0);
        const dueActual = Math.max(0, sale.totalCents - paidActual);

        setPreviewDoc({
          docTitle:
            paymentMode === 'INSTALLMENT_PLAN'
              ? 'INSTALLMENT SALE AGREEMENT & TAX INVOICE'
              : 'COMMERCIAL INVOICE',
          docNumber: sale.invoiceNumber,
          issuedAt: sale.createdAt,
          projectTitle: projectTitle.trim() || undefined,
          customerName: sale.customerName || custName.trim() || 'Walk-in Customer',
          customerPhone: custPhone.trim() || undefined,
          customerCnic: custCnic.trim() || undefined,
          customerAddress: custAddress.trim() || undefined,
          salesmanName: activeDraftToFinalize.salesmanName,
          cashierName: user?.fullName || user?.username || 'Cashier',
          items: (sale.items || []).map((si: any) => ({
            name: si.productName || si.name,
            sku: si.sku,
            unit: si.unit || 'PIECE',
            quantity: si.quantity,
            unitPriceCents: si.unitPriceCents,
            discountCents: si.discountCents,
            totalCents: si.totalCents,
            serialNumber: si.serialNumber,
            warrantyDays: si.warrantyDays,
            technicalSpecs: si.notes
          })),
          subtotalCents: sale.subtotalCents,
          discountCents: sale.discountCents,
          taxCents: sale.taxCents,
          markupCents: installmentContract?.markupCents || 0,
          totalCents: sale.totalCents,
          paidCents: paidActual,
          balanceDueCents: dueActual,
          notes: sale.notes,
          installmentContract,
          signatureSeal,
          warrantyStickers
        });

        setActiveDraftToFinalize(null);
        setDraftItems([]);
        setTxDiscountRupees(0);
        showToast(
          'success',
          `Finalized Draft ${activeDraftToFinalize.draftNumber} -> Signed Invoice ${sale.invoiceNumber} (Salesman: ${activeDraftToFinalize.salesmanName}, Cashier: ${user?.fullName || user?.username}).`
        );
        await loadAllTradeData();
        return;
      }

      const res = await POSBridge.trade.createInvoice({
        storeId: activeStoreId,
        userId: user?.id,
        userName: user?.fullName,
        customerId: selectedCustomerId || undefined,
        newCustomer: custName.trim()
          ? {
              name: custName.trim(),
              phone: custPhone.trim() || '03000000000',
              cnic: custCnic.trim() || undefined,
              address: custAddress.trim() || undefined
            }
          : undefined,
        transactionDiscountCents: Money.toCents(txDiscountRupees || 0),
        notes: [projectTitle.trim() ? `Project: ${projectTitle.trim()}` : '', invoiceNotes.trim()].filter(Boolean).join(' | ') || undefined,
        paymentMode,
        paymentMethod,
        referenceNumber: paymentRef.trim() || undefined,
        paidNowCents: paymentMode === 'CREDIT_KHATA' ? Money.toCents(paidNowRupees || 0) : undefined,
        allowDefaulterOverride,
        installmentPlan:
          paymentMode === 'INSTALLMENT_PLAN'
            ? {
                markupPct: emiMarkupPct,
                downPaymentCents: Money.toCents(emiDownPaymentRupees || 0),
                tenureCount: emiTenureCount,
                frequency: emiFrequency,
                firstDueDate: emiFirstDueDate,
                guarantor1: g1Name.trim()
                  ? { name: g1Name.trim(), phone: g1Phone.trim(), cnic: g1Cnic.trim(), relation: g1Relation.trim() }
                  : undefined,
                guarantor2: g2Name.trim()
                  ? { name: g2Name.trim(), phone: g2Phone.trim(), cnic: g2Cnic.trim() }
                  : undefined
              }
            : undefined,
        items: draftItems.map((it) => ({
          productId: it.productId,
          quantity: it.quantity,
          unitPriceCents: Money.toCents(it.unitPriceRupees),
          discountCents: Money.toCents(it.discountRupees || 0),
          serialNumbers: it.serialNumbersInput
            .split(/[\n,;]+/)
            .map((s) => s.trim())
            .filter(Boolean),
          warrantyDays: it.warrantyDays,
          technicalNote: it.technicalNote.trim() || undefined
        }))
      });

      if (!res?.success) {
        showToast('error', res?.error || 'Invoice creation failed.');
        return;
      }

      const { sale, installmentContract, signatureSeal, warrantyStickers } = res.data;
      const paidActual =
        paymentMode === 'FULL_PAYMENT'
          ? sale.totalCents
          : paymentMode === 'INSTALLMENT_PLAN'
            ? installmentContract?.downPaymentCents || 0
            : Money.toCents(paidNowRupees || 0);
      const dueActual = Math.max(0, sale.totalCents - paidActual);

      const waMsg =
        `*${tradeConfig.storeName} — Official Signed Invoice ${sale.invoiceNumber}*\n` +
        `Customer: ${custName.trim() || 'Walk-in Customer'}\n` +
        `Total Amount: *${Money.formatPKR(sale.totalCents)}*\n` +
        `Paid: ${Money.formatPKR(paidActual)} | Balance: *${Money.formatPKR(dueActual)}*\n` +
        `Ed25519 Anti-Forgery Seal: \`${signatureSeal.sealCode}\`\n` +
        `Verify Online: ${signatureSeal.verificationUrl}`;

      setPreviewDoc({
        docTitle:
          paymentMode === 'INSTALLMENT_PLAN'
            ? 'INSTALLMENT SALE AGREEMENT & TAX INVOICE'
            : 'COMMERCIAL INVOICE',
        docNumber: sale.invoiceNumber,
        issuedAt: sale.createdAt,
        projectTitle: projectTitle.trim() || undefined,
        customerName: custName.trim() || 'Walk-in Customer',
        customerPhone: custPhone.trim() || undefined,
        customerCnic: custCnic.trim() || undefined,
        customerAddress: custAddress.trim() || undefined,
        cashierName: user?.fullName || user?.username || undefined,
        items: (sale.items || []).map((si: any) => ({
          name: si.productName || si.name,
          sku: si.sku,
          unit: si.unit || 'PIECE',
          quantity: si.quantity,
          unitPriceCents: si.unitPriceCents,
          discountCents: si.discountCents,
          totalCents: si.totalCents,
          serialNumber: si.serialNumber,
          warrantyDays: si.warrantyDays,
          technicalSpecs: si.notes
        })),
        subtotalCents: sale.subtotalCents,
        discountCents: sale.discountCents,
        taxCents: sale.taxCents,
        markupCents: installmentContract?.markupCents || 0,
        totalCents: sale.totalCents,
        paidCents: paidActual,
        balanceDueCents: dueActual,
        notes: sale.notes,
        installmentContract,
        signatureSeal,
        whatsappShareUrl: custPhone.trim() ? buildWhatsAppWebUrl(custPhone.trim(), waMsg) : undefined,
        warrantyStickers
      });

      setDraftItems([]);
      setTxDiscountRupees(0);
      showToast('success', `Signed A4 Invoice ${sale.invoiceNumber} (${signatureSeal.sealCode}) created.`);
      await loadAllTradeData();
    } finally {
      setIsSubmittingDoc(false);
    }
  };

  const handleConvertQuotationNow = async (doc: any) => {
    const res = await POSBridge.trade.convertQuotation(doc.id, {
      storeId: activeStoreId,
      userId: user?.id,
      userName: user?.fullName,
      paymentMode: 'FULL_PAYMENT',
      paymentMethod: PaymentMethod.CASH
    });
    if (!res?.success) {
      showToast('error', res?.error || 'Could not convert quotation.');
      return;
    }
    const { sale, signatureSeal } = res.data;
    setPreviewDoc({
      docTitle: 'COMMERCIAL INVOICE',
      docNumber: sale.invoiceNumber,
      issuedAt: sale.createdAt,
      customerName: doc.customerName,
      customerPhone: doc.customerPhone,
      customerCnic: doc.customerCnic,
      customerAddress: doc.customerAddress,
      items: (sale.items || []).map((si: any) => ({
        name: si.productName || si.name,
        sku: si.sku,
        unit: si.unit || 'PIECE',
        quantity: si.quantity,
        unitPriceCents: si.unitPriceCents,
        discountCents: si.discountCents,
        totalCents: si.totalCents,
        serialNumber: si.serialNumber,
        warrantyDays: si.warrantyDays
      })),
      subtotalCents: sale.subtotalCents,
      discountCents: sale.discountCents,
      taxCents: sale.taxCents,
      totalCents: sale.totalCents,
      paidCents: sale.totalCents,
      balanceDueCents: 0,
      notes: sale.notes,
      signatureSeal
    });
    showToast('success', `Converted ${doc.docNumber} -> Signed Invoice ${sale.invoiceNumber} & deducted stock.`);
    await loadAllTradeData();
  };

  // --------------------------------------------------------------------------
  // Stock In / Stock Out Submit
  // --------------------------------------------------------------------------
  const handleStockInOutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockProductId) {
      showToast('error', 'Select a product first.');
      return;
    }
    const parsedSerials = stockSerialsText
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const effectiveDirection = activeSection === 'STOCK_OUT' ? 'STOCK_OUT' : 'STOCK_IN';
    if (effectiveDirection === 'STOCK_IN') {
      const res = await POSBridge.trade.stockIn({
        storeId: activeStoreId,
        userId: user?.id,
        productId: stockProductId,
        quantity: stockQty,
        unitCostCents: Money.toCents(stockCostRupees),
        newSellingPriceCents: stockSellRupees > 0 ? Money.toCents(stockSellRupees) : undefined,
        supplierName: stockSupplier.trim() || undefined,
        purchaseRef: stockRefNo.trim() || undefined,
        serialNumbers: parsedSerials,
        initialStatus: stockInitialStatus,
        autoGenerateUnitBarcodes,
        warrantyDays: stockWarrantyDays,
        notes: stockNotes.trim() || undefined
      });
      if (!res?.success) {
        showToast('error', res?.error || 'Stock-In failed.');
        return;
      }
      setStockSerialsText('');
      setStockNotes('');
      showToast(
        'success',
        `Stock-In recorded: +${res.data.addedQty} units (New stock: ${res.data.newStock})${res.data.registeredSerials.length ? ` • ${res.data.registeredSerials.length} serial(s) registered` : ''}.`
      );
      await loadAllTradeData();
    } else {
      const res = await POSBridge.trade.stockOut({
        storeId: activeStoreId,
        userId: user?.id,
        userName: user?.fullName,
        mode: stockOutMode,
        productId: stockProductId,
        quantity: stockQty,
        customerName: stockOutParty.trim() || undefined,
        customerPhone: stockOutPhone.trim() || undefined,
        projectTitle: stockOutProject.trim() || undefined,
        serialNumbers: parsedSerials,
        replacementSerialIn: stockOutMode === 'RMA_WARRANTY_SWAP' ? stockRmaDefectiveSn.trim() : undefined,
        referenceNo: stockRefNo.trim() || undefined,
        notes: stockNotes.trim() || undefined
      });
      if (!res?.success) {
        showToast('error', res?.error || 'Stock-Out failed.');
        return;
      }
      setStockSerialsText('');
      setStockRmaDefectiveSn('');
      setStockNotes('');
      showToast(
        'success',
        `Movement recorded (${stockOutMode}): ${res.data.deltaQty > 0 ? '+' : ''}${res.data.deltaQty} (New stock: ${res.data.newStock})${res.data.challan ? ` • Challan ${res.data.challan.docNumber}` : ''}.`
      );
      await loadAllTradeData();
    }
  };

  // --------------------------------------------------------------------------
  // Collect Installment Payment Submit
  // --------------------------------------------------------------------------
  const handleCollectInstallmentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectingContract || collectAmountRupees <= 0) return;
    const res = await POSBridge.trade.collectInstallment({
      contractId: collectingContract.id,
      amountCents: Money.toCents(collectAmountRupees),
      method: collectMethod,
      referenceNumber: collectRef.trim() || undefined,
      userId: user?.id,
      userName: user?.fullName,
      notes: collectNotes.trim() || undefined
    });
    if (!res?.success) {
      showToast('error', res?.error || 'Payment collection failed.');
      return;
    }
    const d = res.data;
    setCollectingContract(null);
    setCollectRef('');
    setCollectNotes('');
    setPreviewDoc({
      docTitle: 'OFFICIAL INSTALLMENT PAYMENT RECEIPT',
      docNumber: d.receiptNumber,
      issuedAt: new Date().toISOString(),
      customerName: d.contract.customerName,
      customerPhone: d.contract.customerPhone,
      customerCnic: d.contract.customerCnic,
      customerAddress: d.contract.customerAddress,
      items: [
        {
          name: `Installment Payment against Invoice ${d.contract.invoiceNumber} (Contract ${d.contract.contractNumber})`,
          unit: 'EMI',
          quantity: 1,
          unitPriceCents: d.paidCents,
          totalCents: d.paidCents
        }
      ],
      subtotalCents: d.paidCents,
      discountCents: 0,
      taxCents: 0,
      totalCents: d.paidCents,
      paidCents: d.paidCents,
      balanceDueCents: d.remainingBalanceCents,
      installmentContract: d.contract,
      signatureSeal: d.signatureSeal,
      whatsappShareUrl: d.whatsappReceiptUrl
    });
    showToast('success', `Receipt ${d.receiptNumber} signed (${d.signatureSeal.sealCode}). Remaining balance: ${Money.formatPKR(d.remainingBalanceCents)}.`);
    await loadAllTradeData();
  };

  // --------------------------------------------------------------------------
  // Save Paper Invoice Designer / Defaulter Rules
  // --------------------------------------------------------------------------
  const handleSaveTradeConfiguration = async () => {
    setIsSavingConfig(true);
    try {
      const res = await POSBridge.trade.saveConfig(activeStoreId, {
        paperInvoiceConfig: tradeConfig.paperInvoiceConfig,
        defaulterSettings: tradeConfig.defaulterSettings,
        storePhone: tradeConfig.storePhone,
        storeAddress: tradeConfig.storeAddress,
        storeCity: tradeConfig.storeCity
      });
      if (res?.success) {
        setTradeConfig(res.data);
        showToast('success', 'Saved A4/A5 Paper Invoice Design & Defaulter Rules for this business license.');
        await loadAllTradeData();
      } else {
        showToast('error', res?.error || 'Could not save configuration.');
      }
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleImageFileUpload = (field: 'logoDataUrl' | 'stampDataUrl', file?: File | null) => {
    if (!file) return;
    if (file.size > 600 * 1024) {
      showToast('error', 'Please select a PNG/JPG image under 600 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setTradeConfig((prev) => ({
        ...prev,
        paperInvoiceConfig: {
          ...prev.paperInvoiceConfig,
          [field]: String(reader.result || '')
        }
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleRunInvoiceVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyQuery.trim()) return;
    const outcome = await POSBridge.trade.verifyInvoice(verifyQuery.trim(), activeStoreId);
    setVerifyResult(outcome);
    initializeRefundPanelFromOutcome(outcome);
  };

  const handleOpenVerifiedInvoiceA4 = () => {
    const d = verifyResult?.dossier;
    if (!d) return;
    setPreviewDoc({
      docTitle:
        d.docKind === 'QUOTATION'
          ? 'QUOTATION / BOQ ESTIMATE'
          : d.docKind === 'DELIVERY_CHALLAN'
            ? 'SITE DELIVERY CHALLAN / GATE PASS'
            : d.installmentContract
              ? 'INSTALLMENT SALE AGREEMENT & TAX INVOICE'
              : 'COMMERCIAL INVOICE',
      docNumber: d.invoiceNumber,
      issuedAt: d.issuedAt,
      isDeliveryChallanOnly: d.docKind === 'DELIVERY_CHALLAN',
      customerName: d.customerName || 'Walk-in Customer',
      customerPhone: d.customerPhone || undefined,
      customerCnic: d.customerCnic || undefined,
      customerAddress: d.customerAddress || undefined,
      salesmanName: d.salesmanName || undefined,
      cashierName: d.cashierName || undefined,
      items: (d.items || []).map((it: any) => ({
        name: it.name,
        sku: it.sku,
        unit: it.unit || 'PIECE',
        quantity: it.quantity,
        unitPriceCents: it.unitPriceCents,
        discountCents: it.discountCents,
        totalCents: it.totalCents,
        serialNumber: it.serialNumberText || undefined,
        warrantyDays: it.warrantyDays,
        technicalSpecs: it.technicalSpecs || undefined
      })),
      subtotalCents: d.subtotalCents,
      discountCents: d.discountCents,
      taxCents: d.taxCents,
      markupCents: d.markupCents || 0,
      totalCents: d.totalCents,
      paidCents: d.paidCents,
      balanceDueCents: d.balanceDueCents,
      notes: d.notes || undefined,
      installmentContract: d.installmentContract || null,
      signatureSeal: d.signatureMeta || null
    });
  };

  const handleExecuteAdminVerifiedRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    const dossier = verifyResult?.dossier;
    if (!dossier?.saleId) {
      showToast('error', 'Local sale record is required on this terminal to process an inventory refund.');
      return;
    }
    if (!isAdminUser) {
      showToast('error', 'ACCESS DENIED: Only an Administrator can authorize and process invoice refunds.');
      return;
    }

    const selectedLines = (dossier.items || [])
      .map((it: any) => {
        const sel = refundSelectionMap[it.saleItemId];
        if (!sel?.selected || Number(sel.quantity || 0) <= 0) return null;
        const activeSoldUnits = (it.units || []).filter((u: any) => u.status === 'SOLD');
        return {
          saleItemId: it.saleItemId,
          quantity: Math.min(Number(it.remainingRefundableQty || 0), Number(sel.quantity || 0)),
          disposition: sel.disposition,
          warrantySelected: Boolean(it.warrantySelected),
          name: it.name,
          requiresPhysicalUnitMatch: activeSoldUnits.length > 0,
          activeSoldUnits
        };
      })
      .filter(Boolean) as Array<{
        saleItemId: string;
        quantity: number;
        disposition: 'ON_DISPLAY' | 'IN_STOCK' | 'UNDER_REPAIR' | 'RETURNED';
        warrantySelected: boolean;
        name: string;
        requiresPhysicalUnitMatch: boolean;
        activeSoldUnits: any[];
      }>;

    if (selectedLines.length === 0) {
      showToast('error', 'Select at least one refundable line item and quantity > 0.');
      return;
    }

    // Enforce physical device sticker / serial verification on every tracked unit line before refunding!
    const verifiedUnitIdSet = new Set(verifiedDeviceUnitsOnSale.map((v) => v.unitId));
    const unverifiedDeviceLine = selectedLines.find((line) => {
      if (!line.requiresPhysicalUnitMatch) return false;
      const needed = Math.min(line.activeSoldUnits.length, Math.max(1, Math.round(line.quantity)));
      const matchedCount = line.activeSoldUnits.filter((u: any) => verifiedUnitIdSet.has(u.unitId)).length;
      return matchedCount < needed;
    });

    if (unverifiedDeviceLine && !sealMissingStickerOverride) {
      showToast(
        'error',
        `Scan the warranty barcode sticker or manufacturer S/N on "${unverifiedDeviceLine.name}" first to verify it is the exact same device sold on this bill!`
      );
      return;
    }

    if (unverifiedDeviceLine && sealMissingStickerOverride && !sealManualChassisSerialNote.trim()) {
      showToast(
        'error',
        'Enter the physical chassis / BIOS serial inspection note when overriding a missing or damaged warranty sticker.'
      );
      return;
    }

    const selectedHasNoWarranty = selectedLines.some((l) => !l.warrantySelected);
    if (selectedHasNoWarranty && !sealNoWarrantyOverride) {
      showToast(
        'error',
        'One or more selected items had NO WARRANTY (0 Days) on the original bill. Tick the Admin No-Warranty Override checkbox to authorize this exception refund.'
      );
      return;
    }

    if (!sealRefundReason.trim()) {
      showToast('error', 'Please enter a refund / return reason for the immutable audit log.');
      return;
    }

    const customRupeesTrimmed = sealRefundCustomAmountRupees.trim();
    const customTotalRefundCents =
      customRupeesTrimmed !== '' && !Number.isNaN(Number(customRupeesTrimmed))
        ? Money.toCents(Math.max(0, Number(customRupeesTrimmed)))
        : undefined;

    setIsSubmittingSealRefund(true);
    try {
      const res = await POSBridge.trade.refundVerifiedInvoice({
        saleId: dossier.saleId,
        storeId: activeStoreId,
        callerUserId: user?.id,
        callerName: user?.fullName || user?.username || 'Administrator',
        callerRole: user?.role || '',
        refundMethod: sealRefundMethod,
        reason: sealRefundReason.trim(),
        acknowledgeNoWarrantyOverride: sealNoWarrantyOverride,
        scannedDeviceCodes: verifiedDeviceUnitsOnSale.map(
          (v) => v.unitBarcode || v.unitCode || v.serialNumber || v.scannedCode
        ),
        acknowledgeMissingStickerOverride: sealMissingStickerOverride,
        manualChassisSerialNote: sealManualChassisSerialNote.trim() || undefined,
        customTotalRefundCents,
        items: selectedLines.map((l) => ({
          saleItemId: l.saleItemId,
          quantity: l.quantity,
          disposition: l.disposition,
          unitIds: l.activeSoldUnits
            .filter((u: any) => verifiedUnitIdSet.has(u.unitId))
            .map((u: any) => u.unitId)
        }))
      });

      if (!res?.success) {
        showToast('error', res?.error || 'Refund failed.');
        return;
      }

      showToast(
        'success',
        `Refund processed for ${dossier.invoiceNumber}: ${Money.formatPKR(res.data.totalRefundCents)} (${res.data.newStatus}). Stock & unit status updated.`
      );

      // Re-verify immediately in place so the dossier reflects REFUNDED / PARTIALLY_REFUNDED and remaining quantities!
      const queryToRefresh = verifyQuery.trim() || verifyResult?.sealCode || dossier.invoiceNumber;
      const refreshed = await POSBridge.trade.verifyInvoice(queryToRefresh, activeStoreId);
      setVerifyResult(refreshed);
      initializeRefundPanelFromOutcome(refreshed);
      await loadAllTradeData();
    } finally {
      setIsSubmittingSealRefund(false);
    }
  };

  const samplePreviewHtml = useMemo(() => {
    const sampleItem =
      lockedBusinessType === 'computer_laptop'
        ? {
            name: 'Lenovo ThinkPad T14 Gen 4 (Core i7 / 16GB / 512GB NVMe)',
            sku: 'LAP-T14-G4',
            unit: 'PIECE',
            price: 28500000,
            sn: 'PF4X9821-UNT01',
            wDays: 365,
            specs: '14" IPS FHD+ • Core i7-1355U • 1 Year Official Warranty'
          }
        : lockedBusinessType === 'electronics_appliances'
          ? {
              name: 'Gree 1.5 Ton Fairy Split DC Inverter AC',
              sku: 'AC-GREE-18F',
              unit: 'SET',
              price: 28500000,
              sn: 'GR18F-994821',
              wDays: 1095,
              specs: 'Heat & Cool • T3 Compressor • 3 Years Compressor Warranty'
            }
          : lockedBusinessType === 'electrical_sanitary'
            ? {
                name: 'Pakistan Cables 7/29 Pure Copper 90m Coils (x5)',
                sku: 'CAB-729-90M',
                unit: 'COIL',
                price: 28500000,
                sn: 'LOT-PKC-2026',
                wDays: 365,
                specs: '99.9% Pure Copper • PVC Insulated • Site BOQ Supply'
              }
            : {
                name: '6kW IP65 Hybrid Solar Inverter',
                sku: 'SOL-INV-6KW',
                unit: 'PIECE',
                price: 28500000,
                sn: 'SN-INV6K-992841',
                wDays: 1825,
                specs: 'Dual MPPT • Pure Sine Wave • 5 Years Official Warranty'
              };

    return buildSignedPaperInvoiceHtml({
      storeName: tradeConfig.storeName,
      storePhone: tradeConfig.storePhone || '+92 300 1234567',
      storeAddress: tradeConfig.storeAddress || 'Main Commercial Boulevard',
      storeCity: tradeConfig.storeCity || 'Lahore',
      config: tradeConfig.paperInvoiceConfig,
      doc: {
        docTitle: 'INSTALLMENT SALE AGREEMENT & INVOICE',
        docNumber: 'INV-SAMPLE-001',
        issuedAt: new Date().toISOString(),
        customerName: 'Muhammad Tariq',
        customerPhone: '0300-1234567',
        customerCnic: '35202-1234567-1',
        customerAddress: 'House 14, Block C, Model Town',
        salesmanName: 'Ali Salesman',
        cashierName: 'Sara Cashier',
        items: [
          {
            name: sampleItem.name,
            sku: sampleItem.sku,
            unit: sampleItem.unit,
            quantity: 1,
            unitPriceCents: sampleItem.price,
            totalCents: sampleItem.price,
            serialNumber: sampleItem.sn,
            warrantyDays: sampleItem.wDays,
            technicalSpecs: sampleItem.specs
          }
        ],
        subtotalCents: 28500000,
        discountCents: 0,
        taxCents: 0,
        markupCents: 1850000,
        totalCents: 30350000,
        paidCents: 10000000,
        balanceDueCents: 20350000,
        installmentContract: {
          contractNumber: 'EMI-2026-01',
          cashPriceCents: 28500000,
          markupCents: 1850000,
          downPaymentCents: 10000000,
          financedPrincipalCents: 20350000,
          tenureCount: 3,
          frequency: 'MONTHLY',
          guarantor1: { name: 'Bilal Ahmed', phone: '0321-7654321', cnic: '35202-9876543-9', relation: 'Brother' },
          schedules: [
            { sequenceNo: 1, dueDate: computeNextMonthYmd(), amountCents: 6783300, paidCents: 0, remainingCents: 6783300, status: 'UPCOMING' },
            { sequenceNo: 2, dueDate: computeNextMonthYmd(), amountCents: 6783300, paidCents: 0, remainingCents: 6783300, status: 'UPCOMING' },
            { sequenceNo: 3, dueDate: computeNextMonthYmd(), amountCents: 6783400, paidCents: 0, remainingCents: 6783400, status: 'UPCOMING' }
          ]
        },
        signatureSeal: {
          sealCode: 'SIG-8K4M-9P2X-7R3W-C5D8',
          payloadSha256: 'a94f3c8e21b407d65e81f92a3b44c0d188ef92014c22b19a77e1029384756abc',
          chainHash: '7f2e91c4b801a3d29e4410bc',
          keyId: tradeConfig.signingKeyInfo?.keyId || 'invk_store_ed25519',
          verificationUrl: 'http://161.97.163.157:4000/verify-invoice',
          qrSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><rect width="29" height="29" fill="#fff"/><rect x="2" y="2" width="7" height="7" fill="#0f172a"/><rect x="3" y="3" width="5" height="5" fill="#fff"/><rect x="4" y="4" width="3" height="3" fill="#0f172a"/><rect x="20" y="2" width="7" height="7" fill="#0f172a"/><rect x="21" y="3" width="5" height="5" fill="#fff"/><rect x="22" y="4" width="3" height="3" fill="#0f172a"/><rect x="2" y="20" width="7" height="7" fill="#0f172a"/><rect x="3" y="21" width="5" height="5" fill="#fff"/><rect x="4" y="22" width="3" height="3" fill="#0f172a"/><rect x="11" y="11" width="7" height="7" fill="#0f172a"/></svg>`
        }
      }
    });
  }, [tradeConfig]);

  const filteredCatalog = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const onDisplayProductIds = isSalesmanOnly
      ? new Set(serials.filter((s) => s.status === 'ON_DISPLAY').map((s) => s.productId || s.product_id))
      : null;
    const base = isSalesmanOnly
      ? products.filter((p) => !p.serialTrackingEnabled || onDisplayProductIds?.has(p.id))
      : products;
    if (!q) return base.slice(0, 30);
    return base
      .filter(
        (p) =>
          (p.name || '').toLowerCase().includes(q) ||
          (p.sku || '').toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q) ||
          (p.modelNumber || '').toLowerCase().includes(q) ||
          (p.technicalSpecs || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [products, productSearch, isSalesmanOnly, serials]);

  const sectionTitleMap: Record<TradeSection, { title: string; subtitle: string }> = {
    INVOICING: {
      title: isSalesmanOnly
        ? 'Salesman Counter — Create Draft Sale'
        : roleUp === 'CASHIER'
          ? 'Cashier Counter — Finalize Drafts & Issue Invoices'
          : 'Counter & Commercial Invoicing',
      subtitle: isSalesmanOnly
        ? 'Scan On-Display unit barcodes and send Draft Sales to the Cashier desk for payment.'
        : 'Collect payment for Salesman Draft Sales, issue Ed25519 signed A4 invoices, or generate quotations.'
    },
    STOCK_IN: {
      title: 'Stock In (Supplier GRN)',
      subtitle: 'Receive supplier stock, record manufacturer serial numbers, generate unique unit barcodes, and choose Backroom vs On Display.'
    },
    STOCK_OUT: {
      title: 'Stock Out & Site Delivery Challans',
      subtitle: 'Dispatch project materials, log site returns, process warranty RMA swaps, or write off damaged units.'
    },
    INSTALLMENTS: {
      title: 'EMI Installment Contracts',
      subtitle: 'Manage active installment plans, collect monthly qists, and issue signed payment receipts.'
    },
    DEFAULTERS: {
      title: 'Defaulters & Overdue Watchlist',
      subtitle: 'Track missed installments, overdue balances, guarantor contacts, and recovery follow-up notes.'
    },
    WHATSAPP: {
      title: 'WhatsApp Web Reminders Queue',
      subtitle: 'Send 1-click upcoming, due-today, and overdue installment reminders directly via WhatsApp Web.'
    },
    INVOICE_DESIGNER: {
      title: 'A4 / A5 Paper Invoice Designer',
      subtitle: 'Customize letterhead, logo, bank/Raast details, warranty terms, and paper layout for this business license.'
    },
    SEAL_VERIFIER: {
      title: 'Invoice Seal Verification (Anti-Forgery)',
      subtitle: 'Scan the QR code or 1D seal barcode on any paper invoice with a scanner gun — or type the 16-char code as a fallback.'
    },
    SETTINGS: {
      title: 'Trade & Defaulter Settings',
      subtitle: 'Configure defaulter escalation thresholds, late fees, and WhatsApp reminder templates.'
    }
  };

  const pendingDrafts = draftSalesQueue.filter((d) => d.status === 'PENDING_CASHIER');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '14px' }}>
      {/* Clean Dedicated Page Header (No clustered sub-tabs; Business Type locked by Licensing Authority) */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          flexWrap: 'wrap',
          padding: '12px 16px',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '10px'
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '16.5px', fontWeight: 800, color: 'var(--text-primary)' }}>
            {sectionTitleMap[activeSection].title}
          </h2>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            {sectionTitleMap[activeSection].subtitle}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span
            style={{
              padding: '5px 11px',
              borderRadius: '8px',
              fontSize: '11px',
              fontWeight: 700,
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent-indigo)',
              border: '1px solid var(--border-accent)'
            }}
            title="Business type is assigned and locked by the Licensing Authority"
          >
            {lockedBusinessTypeLabel}
          </span>
          <button type="button" className="btn-secondary" style={{ padding: '6px 10px' }} onClick={loadAllTradeData} title="Refresh">
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {notice && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: '8px',
            backgroundColor: notice.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
            border: `1px solid ${notice.type === 'success' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)'}`,
            color: notice.type === 'success' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
            fontSize: '12px',
            fontWeight: 700,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* ========================================================================
          SECTION 1: COUNTER & COMMERCIAL INVOICING (SALESMAN DRAFT -> CASHIER FINALIZE)
          ======================================================================== */}
      {activeSection === 'INVOICING' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {/* Pending Salesman Drafts Queue (Visible to Cashier & Admin for 1-click checkout) */}
          {canFinalizePayment && pendingDrafts.length > 0 && (
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1.5px solid rgba(99, 102, 241, 0.4)', borderRadius: '10px', padding: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--accent-indigo)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <UserCheck size={16} />
                  <span>Pending Salesman Draft Sales Ready for Cashier Checkout ({pendingDrafts.length})</span>
                </div>
                {activeDraftToFinalize && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: '11px', padding: '4px 10px' }}
                    onClick={() => {
                      setActiveDraftToFinalize(null);
                      setDraftItems([]);
                    }}
                  >
                    Exit Draft ({activeDraftToFinalize.draftNumber})
                  </button>
                )}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: '10px' }}>
                {pendingDrafts.map((dr) => {
                  const isLoaded = activeDraftToFinalize?.id === dr.id;
                  return (
                    <div
                      key={dr.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '8px',
                        backgroundColor: isLoaded ? 'var(--accent-soft)' : 'var(--bg-surface-elevated)',
                        border: isLoaded ? '1.5px solid var(--accent-indigo)' : '1px solid var(--border-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className="mono" style={{ fontWeight: 800, fontSize: '12px' }}>{dr.draftNumber}</span>
                        <span className="mono" style={{ fontWeight: 800, color: 'var(--price-text)', fontSize: '13px' }}>
                          {Money.formatPKR(dr.totalCents || 0)}
                        </span>
                      </div>
                      <div style={{ fontSize: '12px', fontWeight: 700 }}>{dr.customerName}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        Salesman: <strong>{dr.salesmanName}</strong> • {(dr.items || []).length} item(s) • {dr.paymentIntent}
                      </div>
                      <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ flex: 1, fontSize: '11.5px', padding: '5px 10px' }}
                          onClick={() => handleLoadDraftForCashier(dr)}
                        >
                          {isLoaded ? 'Loaded — Collect Payment Below' : 'Load & Collect Payment'}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ fontSize: '11px', padding: '5px 8px', color: 'var(--accent-rose)' }}
                          onClick={() => handleCancelDraftSale(dr)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active Draft Banner when Cashier is finalizing a Salesman's Draft */}
          {activeDraftToFinalize && (
            <div style={{
              padding: '10px 14px',
              borderRadius: '8px',
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
              color: 'var(--accent-emerald)',
              fontSize: '12.5px',
              fontWeight: 700,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <span>
                Finalizing Draft {activeDraftToFinalize.draftNumber} created by Salesman {activeDraftToFinalize.salesmanName} — Cashier: {user?.fullName || user?.username}
              </span>
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: '11px', padding: '3px 9px' }}
                onClick={() => {
                  setActiveDraftToFinalize(null);
                  setDraftItems([]);
                }}
              >
                Clear
              </button>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: '16px' }}>
          {/* Left: Document Type, Unit Barcode Scan, Product Picker & Line Items */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {(isSalesmanOnly
                    ? [{ id: 'INVOICE', label: 'Draft Sale (Send to Cashier)' }]
                    : [
                        { id: 'INVOICE', label: 'A4 Commercial Invoice (Cash / Installments)' },
                        { id: 'QUOTATION', label: 'Quotation / BOQ Estimate' },
                        { id: 'DELIVERY_CHALLAN', label: 'Site Delivery Challan' }
                      ]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={docMode === m.id ? 'btn-primary' : 'btn-secondary'}
                      style={{ fontSize: '11.5px', padding: '6px 12px' }}
                      onClick={() => setDocMode(m.id as any)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <span className="mono" style={{ fontSize: '11px', color: 'var(--accent-emerald)', fontWeight: 700 }}>
                  {isSalesmanOnly ? 'On-Display Units Only • Cost Hidden' : `Ed25519 Signed ${tradeConfig.paperInvoiceConfig.paperSize} Output`}
                </span>
              </div>

              {/* Scan Serialized Unit Barcode Directly Into Counter Bill */}
              <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                <div style={{ position: 'relative', flex: 1 }}>
                  <Barcode size={14} color="var(--accent-indigo)" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    type="text"
                    className="form-input mono"
                    style={{ paddingLeft: '34px', fontSize: '12px' }}
                    placeholder="Scan Unit Barcode (27...) or Mfr Serial # to add unit (blocks sold & backroom items)..."
                    value={unitScanQuery}
                    onChange={(e) => setUnitScanQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleScanUnitIntoCart(unitScanQuery);
                      }
                    }}
                  />
                </div>
                <button type="button" className="btn-secondary" onClick={() => handleScanUnitIntoCart(unitScanQuery)}>
                  Add Scanned Unit
                </button>
              </div>

              {/* Fast Product Search & Add */}
              <div style={{ position: 'relative', marginBottom: '8px' }}>
                <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="text"
                  className="form-input"
                  style={{ paddingLeft: '32px' }}
                  placeholder="Search inventory by item name, model, SKU, or barcode to add..."
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', maxHeight: '110px', overflowY: 'auto' }}>
                {filteredCatalog.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '5px 10px', fontSize: '11px' }}
                    title={p.technicalSpecs ? `${p.name} — ${p.technicalSpecs}` : p.name}
                    onClick={() => handleAddProductToDraft(p)}
                  >
                    <Plus size={11} />
                    <span>{p.name}</span>
                    {p.technicalSpecs && (
                      <span style={{ fontSize: '10px', color: 'var(--text-muted)', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        • {p.technicalSpecs}
                      </span>
                    )}
                    <span className="mono" style={{ color: 'var(--price-text)', fontWeight: 800 }}>
                      {Money.formatPKR(p.sellingPriceCents)}
                    </span>
                    <span style={{ color: (p.currentStock || 0) <= 0 ? 'var(--accent-rose)' : 'var(--text-muted)', fontSize: '10px' }}>
                      ({p.currentStock ?? 0} {p.unit || 'PC'})
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Line Items Table with Serial/IMEI & Warranty per line */}
            <div className="table-container" style={{ flex: 1 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Item / Technical Spec &amp; Serial / IMEI</th>
                    <th style={{ width: '74px' }}>Qty</th>
                    <th style={{ width: '104px' }}>Rate (PKR)</th>
                    <th style={{ width: '152px' }}>Warranty</th>
                    <th style={{ textAlign: 'right' }}>Line Total</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {draftItems.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                        Click any item chip above to build a signed A4 invoice, installment contract, quotation, or delivery challan.
                      </td>
                    </tr>
                  ) : (
                    draftItems.map((it) => {
                      const lineGross = Math.max(0, Math.round(it.quantity * it.unitPriceRupees) - (it.discountRupees || 0));
                      return (
                        <tr key={it.key}>
                          <td>
                            <div style={{ fontWeight: 800, fontSize: '12.5px' }}>
                              {it.name} <span className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>({it.sku} • {it.availableStock} avail)</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', marginTop: '6px' }}>
                              <input
                                type="text"
                                className="form-input mono"
                                style={{ height: '28px', fontSize: '11px', padding: '2px 8px' }}
                                placeholder="Serial / IMEI #(s) comma-separated"
                                value={it.serialNumbersInput}
                                onChange={(e) =>
                                  setDraftItems((prev) => prev.map((x) => (x.key === it.key ? { ...x, serialNumbersInput: e.target.value } : x)))
                                }
                              />
                              <input
                                type="text"
                                className="form-input"
                                style={{ height: '28px', fontSize: '11px', padding: '2px 8px' }}
                                placeholder="Spec / Model note on A4 invoice"
                                value={it.technicalNote}
                                onChange={(e) =>
                                  setDraftItems((prev) => prev.map((x) => (x.key === it.key ? { ...x, technicalNote: e.target.value } : x)))
                                }
                              />
                            </div>
                          </td>
                          <td>
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              className="form-input mono"
                              style={{ height: '30px', padding: '2px 6px' }}
                              value={it.quantity}
                              onChange={(e) =>
                                setDraftItems((prev) => prev.map((x) => (x.key === it.key ? { ...x, quantity: Math.max(0.01, Number(e.target.value) || 1) } : x)))
                              }
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              className="form-input mono"
                              style={{ height: '30px', padding: '2px 6px', fontWeight: 700 }}
                              value={it.unitPriceRupees}
                              onChange={(e) =>
                                setDraftItems((prev) => prev.map((x) => (x.key === it.key ? { ...x, unitPriceRupees: Number(e.target.value) || 0 } : x)))
                              }
                            />
                          </td>
                          <td>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              <select
                                className="form-select"
                                style={{ height: '29px', fontSize: '11px', padding: '2px 6px' }}
                                value={
                                  [0, 3, 7, 15, 30, 90, 180, 365, 730, 1095, 1825].includes(Number(it.warrantyDays || 0))
                                    ? String(Number(it.warrantyDays || 0))
                                    : 'CUSTOM'
                                }
                                onChange={(e) => {
                                  const v = e.target.value;
                                  if (v !== 'CUSTOM') {
                                    setDraftItems((prev) =>
                                      prev.map((x) => (x.key === it.key ? { ...x, warrantyDays: Number(v) } : x))
                                    );
                                  }
                                }}
                              >
                                <option value="0">No Warranty (0d)</option>
                                <option value="3">3 Days Check</option>
                                <option value="7">7 Days Check</option>
                                <option value="15">15 Days Check</option>
                                <option value="30">1 Month (30d)</option>
                                <option value="90">3 Months (90d)</option>
                                <option value="180">6 Months (180d)</option>
                                <option value="365">1 Year (365d)</option>
                                <option value="730">2 Years (730d)</option>
                                <option value="1095">3 Years (1095d)</option>
                                <option value="1825">5 Years (1825d)</option>
                                <option value="CUSTOM">Custom ({it.warrantyDays}d)</option>
                              </select>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                <input
                                  type="number"
                                  min="0"
                                  className="form-input mono"
                                  style={{ height: '25px', fontSize: '11px', padding: '1px 6px', width: '68px' }}
                                  title="Exact warranty in days (0 = No Warranty)"
                                  value={it.warrantyDays}
                                  onChange={(e) =>
                                    setDraftItems((prev) =>
                                      prev.map((x) => (x.key === it.key ? { ...x, warrantyDays: Math.max(0, Number(e.target.value) || 0) } : x))
                                    )
                                  }
                                />
                                {Number(it.warrantyDays || 0) <= 0 ? (
                                  <span
                                    style={{
                                      fontSize: '9.5px',
                                      fontWeight: 800,
                                      padding: '2px 5px',
                                      borderRadius: '4px',
                                      backgroundColor: 'rgba(245, 158, 11, 0.16)',
                                      color: 'var(--accent-amber)',
                                      whiteSpace: 'nowrap'
                                    }}
                                  >
                                    NO WARRANTY
                                  </span>
                                ) : (
                                  <span style={{ fontSize: '10px', color: 'var(--accent-emerald)', fontWeight: 700 }}>
                                    {it.warrantyDays}d
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="mono" style={{ textAlign: 'right', fontWeight: 800 }}>
                            PKR {lineGross.toLocaleString()}
                          </td>
                          <td>
                            <button
                              type="button"
                              onClick={() => setDraftItems((prev) => prev.filter((x) => x.key !== it.key))}
                              style={{ background: 'none', border: 'none', color: 'var(--accent-rose)', cursor: 'pointer' }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Saved Quotations & Delivery Challans History */}
            {documents.length > 0 && (
              <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '12px' }}>
                <div style={{ fontSize: '12px', fontWeight: 800, marginBottom: '8px' }}>
                  Recent Quotations (BOQ) &amp; Site Delivery Challans ({documents.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '160px', overflowY: 'auto' }}>
                  {documents.slice(0, 12).map((d) => (
                    <div
                      key={d.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '7px 10px',
                        borderRadius: '7px',
                        backgroundColor: 'var(--bg-surface-elevated)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '11.5px'
                      }}
                    >
                      <div>
                        <strong className="mono">{d.docNumber}</strong> ({d.docType}) — <strong>{d.customerName}</strong>
                        <span style={{ color: 'var(--text-muted)', marginLeft: '8px' }}>{Money.formatPKR(d.totalCents)} • {d.status}</span>
                      </div>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '3px 8px', fontSize: '11px' }}
                          onClick={() =>
                            setPreviewDoc({
                              docTitle: d.docType === 'QUOTATION' ? 'QUOTATION / BOQ ESTIMATE' : 'SITE DELIVERY CHALLAN / GATE PASS',
                              docNumber: d.docNumber,
                              issuedAt: d.createdAt,
                              validUntil: d.validUntil,
                              projectTitle: d.projectTitle,
                              isDeliveryChallanOnly: d.docType === 'DELIVERY_CHALLAN',
                              customerName: d.customerName,
                              customerPhone: d.customerPhone,
                              customerCnic: d.customerCnic,
                              customerAddress: d.customerAddress,
                              items: d.items,
                              subtotalCents: d.subtotalCents,
                              discountCents: d.discountCents,
                              taxCents: d.taxCents,
                              totalCents: d.totalCents,
                              paidCents: 0,
                              balanceDueCents: d.docType === 'QUOTATION' ? d.totalCents : 0,
                              notes: d.notes,
                              signatureSeal: d.signatureSeal
                            })
                          }
                        >
                          <Printer size={11} /> View A4
                        </button>
                        {d.docType === 'QUOTATION' && d.status !== 'CONVERTED' && (
                          <button
                            type="button"
                            className="btn-primary"
                            style={{ padding: '3px 9px', fontSize: '11px' }}
                            onClick={() => handleConvertQuotationNow(d)}
                          >
                            Convert to Invoice
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right: Customer, Cash vs Installment (EMI) Terms, Guarantors & Finalize */}
          <form
            onSubmit={handleFinalizeCommercialDocument}
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '10px',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              overflowY: 'auto'
            }}
          >
            <div style={{ fontSize: '13.5px', fontWeight: 800 }}>Customer, Payment Mode &amp; Installment Contract</div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label className="form-label">Select Existing Customer</label>
                <select
                  className="form-select"
                  value={selectedCustomerId}
                  onChange={(e) => handleSelectExistingCustomer(e.target.value)}
                >
                  <option value="">-- New / Walk-in Client --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.phone})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label">Customer Full Name</label>
                <input type="text" className="form-input" placeholder="e.g. Tariq Mahmood" value={custName} onChange={(e) => setCustName(e.target.value)} />
              </div>
              <div>
                <label className="form-label">WhatsApp / Mobile #</label>
                <input type="text" className="form-input mono" placeholder="0300-1234567" value={custPhone} onChange={(e) => setCustPhone(e.target.value)} />
              </div>
              <div>
                <label className="form-label">CNIC # (Required for EMI)</label>
                <input type="text" className="form-input mono" placeholder="35202-1234567-1" value={custCnic} onChange={(e) => setCustCnic(e.target.value)} />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '8px' }}>
              <input type="text" className="form-input" placeholder="Site / Residential Address" value={custAddress} onChange={(e) => setCustAddress(e.target.value)} />
              <input type="text" className="form-input" placeholder="Project / Site Ref (e.g. 10kW DHA Site)" value={projectTitle} onChange={(e) => setProjectTitle(e.target.value)} />
            </div>

            {docMode === 'INVOICE' && (
              <>
                <div>
                  <label className="form-label">Sale Settlement Structure (May or May Not Be Sold on Installments)</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                    {[
                      { id: 'FULL_PAYMENT', label: 'Direct Paid (Cash / Bank)' },
                      { id: 'INSTALLMENT_PLAN', label: 'Installments (EMI / Qist)' },
                      { id: 'CREDIT_KHATA', label: 'Party Credit (Khata)' }
                    ].map((pm) => (
                      <button
                        key={pm.id}
                        type="button"
                        className={paymentMode === pm.id ? 'btn-primary' : 'btn-secondary'}
                        style={{ padding: '8px 6px', fontSize: '11px' }}
                        onClick={() => setPaymentMode(pm.id as any)}
                      >
                        {pm.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                  <div>
                    <label className="form-label">Payment Channel</label>
                    <select className="form-select" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}>
                      <option value={PaymentMethod.CASH}>Cash</option>
                      <option value={PaymentMethod.BANK_TRANSFER}>Bank Transfer / Cheque</option>
                      <option value={PaymentMethod.RAAST}>Raast Instant</option>
                      <option value={PaymentMethod.JAZZCASH_QR}>JazzCash</option>
                      <option value={PaymentMethod.EASYPAISA_QR}>EasyPaisa</option>
                      <option value={PaymentMethod.CARD_1LINK}>Card / POS</option>
                    </select>
                  </div>
                  <div>
                    <label className="form-label">Bank / Tx Reference</label>
                    <input type="text" className="form-input mono" placeholder="Cheque / Raast #" value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label">Invoice Discount (PKR)</label>
                    <input type="number" min="0" className="form-input mono" value={txDiscountRupees} onChange={(e) => setTxDiscountRupees(Number(e.target.value) || 0)} />
                  </div>
                </div>

                {paymentMode === 'CREDIT_KHATA' && (
                  <div>
                    <label className="form-label">Advance / Partial Paid Today (PKR)</label>
                    <input type="number" min="0" className="form-input mono" value={paidNowRupees} onChange={(e) => setPaidNowRupees(Number(e.target.value) || 0)} />
                  </div>
                )}

                {paymentMode === 'INSTALLMENT_PLAN' && (
                  <div
                    style={{
                      padding: '12px',
                      borderRadius: '9px',
                      backgroundColor: 'var(--accent-soft)',
                      border: '1px solid var(--border-accent)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px'
                    }}
                  >
                    <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)' }}>
                      Installment (EMI) Schedule &amp; Guarantor (Zamin) Builder
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1.2fr', gap: '8px' }}>
                      <div>
                        <label className="form-label">Down Payment (PKR)</label>
                        <input
                          type="number"
                          min="0"
                          className="form-input mono"
                          value={emiDownPaymentRupees}
                          onChange={(e) => setEmiDownPaymentRupees(Number(e.target.value) || 0)}
                        />
                      </div>
                      <div>
                        <label className="form-label">Markup (%)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          className="form-input mono"
                          value={emiMarkupPct}
                          onChange={(e) => setEmiMarkupPct(Number(e.target.value) || 0)}
                        />
                      </div>
                      <div>
                        <label className="form-label">Installments</label>
                        <input
                          type="number"
                          min="1"
                          max="60"
                          className="form-input mono"
                          value={emiTenureCount}
                          onChange={(e) => setEmiTenureCount(Math.max(1, Number(e.target.value) || 1))}
                        />
                      </div>
                      <div>
                        <label className="form-label">Frequency</label>
                        <select className="form-select" value={emiFrequency} onChange={(e) => setEmiFrequency(e.target.value as any)}>
                          <option value="MONTHLY">Monthly</option>
                          <option value="BIWEEKLY">Bi-Weekly</option>
                          <option value="WEEKLY">Weekly</option>
                        </select>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: '8px', alignItems: 'center' }}>
                      <div>
                        <label className="form-label">1st Installment Due Date</label>
                        <input type="date" className="form-input mono" value={emiFirstDueDate} onChange={(e) => setEmiFirstDueDate(e.target.value)} />
                      </div>
                      <div className="mono" style={{ fontSize: '12px', fontWeight: 800, color: 'var(--accent-indigo)', paddingTop: '14px' }}>
                        Est. {emiTenureCount} × {Money.formatPKR(invoiceTotals.perInstallmentCents)} / {emiFrequency.toLowerCase()}
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 0.8fr', gap: '6px' }}>
                      <input type="text" className="form-input" style={{ fontSize: '11.5px' }} placeholder="Guarantor 1 Name" value={g1Name} onChange={(e) => setG1Name(e.target.value)} />
                      <input type="text" className="form-input mono" style={{ fontSize: '11.5px' }} placeholder="Guarantor 1 WhatsApp" value={g1Phone} onChange={(e) => setG1Phone(e.target.value)} />
                      <input type="text" className="form-input mono" style={{ fontSize: '11.5px' }} placeholder="Guarantor 1 CNIC" value={g1Cnic} onChange={(e) => setG1Cnic(e.target.value)} />
                      <input type="text" className="form-input" style={{ fontSize: '11.5px' }} placeholder="Relation" value={g1Relation} onChange={(e) => setG1Relation(e.target.value)} />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                      <input type="text" className="form-input" style={{ fontSize: '11.5px' }} placeholder="Guarantor 2 Name (Optional)" value={g2Name} onChange={(e) => setG2Name(e.target.value)} />
                      <input type="text" className="form-input mono" style={{ fontSize: '11.5px' }} placeholder="Guarantor 2 Phone" value={g2Phone} onChange={(e) => setG2Phone(e.target.value)} />
                      <input type="text" className="form-input mono" style={{ fontSize: '11.5px' }} placeholder="Guarantor 2 CNIC" value={g2Cnic} onChange={(e) => setG2Cnic(e.target.value)} />
                    </div>
                  </div>
                )}

                {(paymentMode === 'INSTALLMENT_PLAN' || paymentMode === 'CREDIT_KHATA') && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                    <input type="checkbox" checked={allowDefaulterOverride} onChange={(e) => setAllowDefaulterOverride(e.target.checked)} />
                    <span>Admin Override: Allow sale even if customer has prior defaulter flag</span>
                  </label>
                )}
              </>
            )}

            <input
              type="text"
              className="form-input"
              placeholder="Remarks / Warranty or Installation Notes printed on A4 document..."
              value={invoiceNotes}
              onChange={(e) => setInvoiceNotes(e.target.value)}
            />

            {/* Totals Summary Box */}
            <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', marginTop: 'auto' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                <span>Subtotal</span>
                <span className="mono">{Money.formatPKR(invoiceTotals.subtotalCents)}</span>
              </div>
              {invoiceTotals.totalDiscountCents > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--accent-amber)' }}>
                  <span>Discount</span>
                  <span className="mono">- {Money.formatPKR(invoiceTotals.totalDiscountCents)}</span>
                </div>
              )}
              {invoiceTotals.markupCents > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--accent-indigo)' }}>
                  <span>Installment Markup ({emiMarkupPct}%)</span>
                  <span className="mono">+ {Money.formatPKR(invoiceTotals.markupCents)}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '16px', fontWeight: 900, marginTop: '6px', paddingTop: '6px', borderTop: '1px solid var(--border-subtle)', color: 'var(--price-text)' }}>
                <span>Total {docMode === 'QUOTATION' ? 'Estimate' : 'Amount'}</span>
                <span className="mono">{Money.formatPKR(invoiceTotals.grandTotalCents)}</span>
              </div>
              {docMode === 'INVOICE' && paymentMode === 'INSTALLMENT_PLAN' && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 800, color: 'var(--accent-rose)', marginTop: '4px' }}>
                  <span>Financed Balance ({emiTenureCount} Installments)</span>
                  <span className="mono">{Money.formatPKR(invoiceTotals.financedCents)}</span>
                </div>
              )}
            </div>

            <button type="submit" className="btn-primary" disabled={isSubmittingDoc || draftItems.length === 0} style={{ padding: '11px', fontSize: '13px', fontWeight: 800 }}>
              <ShieldCheck size={16} />
              <span>
                {isSubmittingDoc
                  ? isSalesmanOnly
                    ? 'Sending Draft to Cashier...'
                    : 'Signing with Ed25519...'
                  : isSalesmanOnly && docMode === 'INVOICE'
                    ? 'Submit Draft Sale to Cashier Counter'
                    : activeDraftToFinalize && docMode === 'INVOICE'
                      ? `Collect Payment & Finalize Draft ${activeDraftToFinalize.draftNumber}`
                      : docMode === 'QUOTATION'
                        ? 'Sign & Generate A4 Quotation'
                        : docMode === 'DELIVERY_CHALLAN'
                          ? 'Sign & Issue Site Delivery Challan'
                          : paymentMode === 'INSTALLMENT_PLAN'
                            ? 'Finalize Signed Installment Contract & A4 Invoice'
                            : 'Finalize Signed A4 Commercial Invoice'}
              </span>
            </button>
          </form>
          </div>
        </div>
      )}

      {/* ========================================================================
          SECTION 2 & 3: DEDICATED STOCK IN (GRN) AND STOCK OUT / CHALLANS PAGES
          ======================================================================== */}
      {(activeSection === 'STOCK_IN' || activeSection === 'STOCK_OUT') && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.25fr', gap: '16px', flex: 1, overflowY: 'auto' }}>
          <form
            onSubmit={handleStockInOutSubmit}
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '10px',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)' }}>
              {activeSection === 'STOCK_IN' ? <ArrowDownCircle size={17} color="var(--accent-emerald)" /> : <ArrowUpCircle size={17} color="var(--accent-amber)" />}
              <span>{activeSection === 'STOCK_IN' ? 'Record Supplier Stock-In (GRN)' : 'Record Stock-Out / Site Dispatch Challan'}</span>
            </div>

            <div>
              <label className="form-label">Select Product / Material *</label>
              <select
                className="form-select"
                value={stockProductId}
                onChange={(e) => {
                  const pid = e.target.value;
                  setStockProductId(pid);
                  const found = products.find((p) => p.id === pid);
                  if (found) {
                    setStockCostRupees(Money.toRupees(found.costPriceCents || 0));
                    setStockSellRupees(Money.toRupees(found.sellingPriceCents || 0));
                    setStockWarrantyDays(found.warrantyDays || 365);
                  }
                }}
                required
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku}) — Stock: {p.currentStock ?? 0} {p.unit || 'PC'}
                  </option>
                ))}
              </select>
            </div>

            {activeSection === 'STOCK_IN' ? (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                  <div>
                    <label className="form-label">Received Qty *</label>
                    <input type="number" min="0.01" step="any" className="form-input mono" value={stockQty} onChange={(e) => setStockQty(Number(e.target.value) || 0)} required />
                  </div>
                  <div>
                    <label className="form-label">Purchase Cost (PKR)</label>
                    <input type="number" min="0" step="any" className="form-input mono" value={stockCostRupees} onChange={(e) => setStockCostRupees(Number(e.target.value) || 0)} />
                  </div>
                  <div>
                    <label className="form-label">Sale Price (PKR)</label>
                    <input type="number" min="0" step="any" className="form-input mono" value={stockSellRupees} onChange={(e) => setStockSellRupees(Number(e.target.value) || 0)} />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 0.9fr', gap: '8px' }}>
                  <div>
                    <label className="form-label">Supplier / Distributor</label>
                    <input type="text" className="form-input" placeholder="e.g. Jinko Solar / Dell Distributor" value={stockSupplier} onChange={(e) => setStockSupplier(e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label">Vendor Bill / Bilty #</label>
                    <input type="text" className="form-input mono" placeholder="GRN-2026-09" value={stockRefNo} onChange={(e) => setStockRefNo(e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label">Warranty (Days)</label>
                    <input type="number" min="0" className="form-input mono" value={stockWarrantyDays} onChange={(e) => setStockWarrantyDays(Number(e.target.value) || 0)} />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', alignItems: 'end' }}>
                  <div>
                    <label className="form-label">Initial Unit Placement</label>
                    <select className="form-select" value={stockInitialStatus} onChange={(e) => setStockInitialStatus(e.target.value as any)}>
                      <option value="IN_STOCK">In Stock (Backroom — hidden from Salesmen)</option>
                      <option value="ON_DISPLAY">On Display (Immediately ready for Salesmen)</option>
                    </select>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', paddingBottom: '8px' }}>
                    <input
                      type="checkbox"
                      checked={autoGenerateUnitBarcodes}
                      onChange={(e) => setAutoGenerateUnitBarcodes(e.target.checked)}
                    />
                    <span>Auto-generate unique Unit Code &amp; Barcode per unit</span>
                  </label>
                </div>
              </>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr', gap: '8px' }}>
                  <div>
                    <label className="form-label">Operation Type</label>
                    <select className="form-select" value={stockOutMode} onChange={(e) => setStockOutMode(e.target.value as any)}>
                      <option value="PROJECT_DISPATCH">Site / Contractor Project Dispatch (Issues Challan)</option>
                      <option value="SITE_RETURN_IN">Unused Material Returned from Site (+Stock In)</option>
                      <option value="RMA_WARRANTY_SWAP">Warranty Claim / RMA Replacement Swap</option>
                      <option value="DAMAGE_WRITE_OFF">Damaged / Defective Write-Off</option>
                    </select>
                  </div>
                  <div>
                    <label className="form-label">Quantity *</label>
                    <input type="number" min="0.01" step="any" className="form-input mono" value={stockQty} onChange={(e) => setStockQty(Number(e.target.value) || 0)} required />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <input type="text" className="form-input" placeholder="Contractor / Plumber / Client Name" value={stockOutParty} onChange={(e) => setStockOutParty(e.target.value)} />
                  <input type="text" className="form-input" placeholder="Site / Project Title" value={stockOutProject} onChange={(e) => setStockOutProject(e.target.value)} />
                </div>
                {stockOutMode === 'RMA_WARRANTY_SWAP' && (
                  <input
                    type="text"
                    className="form-input mono"
                    placeholder="Defective Serial / IMEI Returned by Customer (logged as RMA_WARRANTY)"
                    value={stockRmaDefectiveSn}
                    onChange={(e) => setStockRmaDefectiveSn(e.target.value)}
                  />
                )}
              </>
            )}

            <div>
              <label className="form-label">Scan or Paste Serial / IMEI Numbers (One per line or comma-separated — Optional)</label>
              <textarea
                rows={3}
                className="form-input mono"
                placeholder="Scan inverter, battery, laptop, or GPU serial barcodes here..."
                value={stockSerialsText}
                onChange={(e) => setStockSerialsText(e.target.value)}
              />
            </div>

            <input type="text" className="form-input" placeholder="Godown / Movement Notes..." value={stockNotes} onChange={(e) => setStockNotes(e.target.value)} />

            <button type="submit" className="btn-primary" style={{ padding: '10px', fontWeight: 800 }}>
              {stockDirection === 'STOCK_IN' ? 'Commit Stock-In & Register Serials' : `Execute ${stockOutMode.replace(/_/g, ' ')}`}
            </button>
          </form>

          {/* Live Stock In/Out Movement Audit */}
          <div className="table-container" style={{ overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Type</th>
                  <th style={{ textAlign: 'right' }}>Delta</th>
                  <th style={{ textAlign: 'right' }}>Balance</th>
                  <th>Reference / Reason</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m: any) => (
                  <tr key={m.id}>
                    <td style={{ fontWeight: 700 }}>{m.productName || m.product_name}</td>
                    <td>
                      <span className={`badge ${Number(m.quantity) >= 0 ? 'badge-success' : 'badge-warning'}`}>{m.type}</span>
                    </td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 800, color: Number(m.quantity) >= 0 ? 'var(--accent-emerald)' : 'var(--accent-rose)' }}>
                      {Number(m.quantity) > 0 ? `+${m.quantity}` : m.quantity}
                    </td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>{m.balanceAfter ?? m.balance_after}</td>
                    <td style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                      <strong className="mono">{m.referenceId || m.reference_id}</strong> {m.reason ? `— ${m.reason}` : ''}
                    </td>
                    <td className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {new Date(m.createdAt || m.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================
          TAB 3: SERIAL / IMEI & WARRANTY REGISTRY
          ======================================================================== */}
      {false && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, overflow: 'hidden' }}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                className="form-input"
                style={{ paddingLeft: '32px' }}
                placeholder="Search any Serial / IMEI number, customer name, product, or supplier GRN..."
                value={serialSearch}
                onChange={(e) => setSerialSearch(e.target.value)}
              />
            </div>
            <select className="form-select" style={{ width: '200px' }} value={serialStatusFilter} onChange={(e) => setSerialStatusFilter(e.target.value)}>
              <option value="ALL">All Serial Statuses</option>
              <option value="IN_STOCK">IN_STOCK (Available)</option>
              <option value="SOLD">SOLD (Billed)</option>
              <option value="DISPATCHED">DISPATCHED (Site Challan)</option>
              <option value="RMA_WARRANTY">RMA_WARRANTY (Claim)</option>
            </select>
          </div>

          <div className="table-container" style={{ flex: 1, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Serial / IMEI #</th>
                  <th>Product</th>
                  <th>Status</th>
                  <th>Customer / Site</th>
                  <th>Supplier / GRN</th>
                  <th>Warranty Expires</th>
                </tr>
              </thead>
              <tbody>
                {serials.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                      No serials registered yet. Record serials during Stock-In or A4 Invoicing to track full warranty lifecycle.
                    </td>
                  </tr>
                ) : (
                  serials.map((s: any) => (
                    <tr key={s.id}>
                      <td className="mono" style={{ fontWeight: 800, color: 'var(--accent-cyan)' }}>{s.serial_number}</td>
                      <td style={{ fontWeight: 700 }}>{s.product_name} <span className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>({s.product_sku})</span></td>
                      <td>
                        <span className={`badge ${s.status === 'IN_STOCK' ? 'badge-success' : s.status === 'RMA_WARRANTY' ? 'badge-danger' : 'badge-cyan'}`}>
                          {s.status}
                        </span>
                      </td>
                      <td>{s.customer_name || '—'}</td>
                      <td className="mono" style={{ fontSize: '11.5px' }}>{[s.supplier_name, s.purchase_ref].filter(Boolean).join(' • ') || '—'}</td>
                      <td className="mono" style={{ fontSize: '11.5px' }}>
                        {s.warranty_expires_at ? `${s.warranty_expires_at} (${s.warranty_days}d)` : s.warranty_days ? `${s.warranty_days} days` : '—'}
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
          TAB 4: INSTALLMENT (EMI / QIST) CONTRACTS & PAYMENT COLLECTIONS
          ======================================================================== */}
      {activeSection === 'INSTALLMENTS' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, overflow: 'hidden' }}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: '240px' }}>
              <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                className="form-input"
                style={{ paddingLeft: '32px' }}
                placeholder="Search contract #, invoice #, customer name, phone, or CNIC..."
                value={contractSearch}
                onChange={(e) => setContractSearch(e.target.value)}
              />
            </div>
            {(['ALL', 'ACTIVE', 'OVERDUE', 'DEFAULTER', 'COMPLETED'] as const).map((st) => (
              <button
                key={st}
                type="button"
                className={contractFilter === st ? 'btn-primary' : 'btn-secondary'}
                style={{ fontSize: '11.5px', padding: '7px 12px' }}
                onClick={() => setContractFilter(st)}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="table-container" style={{ flex: 1, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Contract / Invoice</th>
                  <th>Customer &amp; Guarantor</th>
                  <th style={{ textAlign: 'right' }}>Total Contract</th>
                  <th style={{ textAlign: 'right' }}>Paid</th>
                  <th style={{ textAlign: 'right' }}>Remaining</th>
                  <th>Next Due</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {contracts.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                      No installment contracts matching filter. Choose "Installments (EMI / Qist)" when creating an A4 Invoice to generate a contract.
                    </td>
                  </tr>
                ) : (
                  contracts.map((c: any) => {
                    const nextUnpaid = (c.schedules || []).find((s: any) => s.status !== 'PAID');
                    return (
                      <tr key={c.id}>
                        <td>
                          <div className="mono" style={{ fontWeight: 800 }}>{c.contractNumber}</div>
                          <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Inv: {c.invoiceNumber} ({c.tenureCount} × {c.frequency})</div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 700 }}>{c.customerName} <span className="mono" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>({c.customerPhone})</span></div>
                          {c.guarantor1?.name && (
                            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                              Guarantor: {c.guarantor1.name} ({c.guarantor1.phone || 'N/A'})
                            </div>
                          )}
                        </td>
                        <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>{Money.formatPKR(c.totalContractCents)}</td>
                        <td className="mono" style={{ textAlign: 'right', color: 'var(--accent-emerald)', fontWeight: 700 }}>{Money.formatPKR(c.totalPaidCents)}</td>
                        <td className="mono" style={{ textAlign: 'right', color: c.remainingBalanceCents > 0 ? 'var(--accent-rose)' : 'var(--accent-emerald)', fontWeight: 800 }}>
                          {Money.formatPKR(c.remainingBalanceCents)}
                        </td>
                        <td className="mono" style={{ fontSize: '12px' }}>
                          {c.nextDueDate || 'Settled'}
                          {nextUnpaid && (
                            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                              #{nextUnpaid.sequenceNo}: {Money.formatPKR(nextUnpaid.remainingCents)}
                            </div>
                          )}
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              c.status === 'COMPLETED'
                                ? 'badge-success'
                                : c.status === 'DEFAULTER'
                                  ? 'badge-danger'
                                  : c.status === 'OVERDUE'
                                    ? 'badge-warning'
                                    : 'badge-cyan'
                            }`}
                          >
                            {c.status}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            {c.remainingBalanceCents > 0 && (
                              <button
                                type="button"
                                className="btn-primary"
                                style={{ padding: '5px 10px', fontSize: '11px' }}
                                onClick={() => {
                                  setCollectingContract(c);
                                  setCollectAmountRupees(Money.toRupees(nextUnpaid?.remainingCents || c.remainingBalanceCents));
                                }}
                              >
                                <CreditCard size={12} /> Collect Qist
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: '5px 9px', fontSize: '11px' }}
                              onClick={async () => {
                                const saleFull = await POSBridge.sales.getDetails(c.saleId).catch(() => null);
                                const sig = await POSBridge.trade.getDocumentSignature('SALE', c.saleId);
                                setPreviewDoc({
                                  docTitle: 'INSTALLMENT SALE AGREEMENT & STATEMENT',
                                  docNumber: c.invoiceNumber,
                                  issuedAt: c.createdAt,
                                  customerName: c.customerName,
                                  customerPhone: c.customerPhone,
                                  customerCnic: c.customerCnic,
                                  customerAddress: c.customerAddress,
                                  items: (saleFull?.items || []).map((si: any) => ({
                                    name: si.productName || si.name,
                                    sku: si.sku,
                                    unit: si.unit || 'PIECE',
                                    quantity: si.quantity,
                                    unitPriceCents: si.unitPriceCents,
                                    totalCents: si.totalCents,
                                    serialNumber: si.serialNumber,
                                    warrantyDays: si.warrantyDays
                                  })),
                                  subtotalCents: saleFull?.subtotalCents || c.cashPriceCents,
                                  discountCents: saleFull?.discountCents || 0,
                                  taxCents: saleFull?.taxCents || 0,
                                  markupCents: c.markupCents,
                                  totalCents: c.totalContractCents,
                                  paidCents: c.totalPaidCents,
                                  balanceDueCents: c.remainingBalanceCents,
                                  installmentContract: c,
                                  signatureSeal: sig
                                });
                              }}
                            >
                              <Printer size={12} /> A4 Contract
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
        </div>
      )}

      {/* ========================================================================
          TAB 5: DEFAULTERS WATCHLIST, RULES & WHATSAPP WEB REMINDER QUEUE
          ======================================================================== */}
      {/* ========================================================================
          SECTIONS 5, 6 & 7: SEPARATE DEFAULTERS, WHATSAPP REMINDERS & TRADE SETTINGS PAGES
          ======================================================================== */}
      {(activeSection === 'DEFAULTERS' || activeSection === 'WHATSAPP' || activeSection === 'SETTINGS') && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', flex: 1, overflowY: 'auto' }}>
          {/* KPI Cards (Shown on Defaulters & WhatsApp pages) */}
          {activeSection !== 'SETTINGS' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px' }}>
              <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '10px', padding: '14px' }}>
                <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--accent-rose)', textTransform: 'uppercase' }}>Escalated Defaulters</div>
                <div className="mono" style={{ fontSize: '24px', fontWeight: 900, color: 'var(--accent-rose)', marginTop: '4px' }}>
                  {defaultersPayload.summary?.defaultersCount || 0}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  Threshold: &ge;{tradeConfig.defaulterSettings.defaulterThresholdDays}d overdue or &ge;{tradeConfig.defaulterSettings.defaulterMissedInstallmentsCount} missed
                </div>
              </div>

              <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid rgba(245, 158, 11, 0.35)', borderRadius: '10px', padding: '14px' }}>
                <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--accent-amber)', textTransform: 'uppercase' }}>Overdue Amount at Risk</div>
                <div className="mono" style={{ fontSize: '22px', fontWeight: 900, color: 'var(--accent-amber)', marginTop: '4px' }}>
                  {Money.formatPKR(defaultersPayload.summary?.totalOverdueAtRiskCents || 0)}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  Grace window: {tradeConfig.defaulterSettings.gracePeriodDays} day(s)
                </div>
              </div>

              <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid rgba(16, 185, 129, 0.35)', borderRadius: '10px', padding: '14px' }}>
                <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--accent-emerald)', textTransform: 'uppercase' }}>WhatsApp Reminder Queue</div>
                <div className="mono" style={{ fontSize: '24px', fontWeight: 900, color: 'var(--accent-emerald)', marginTop: '4px' }}>
                  {defaultersPayload.whatsappQueue?.length || 0}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  Upcoming ({tradeConfig.defaulterSettings.upcomingReminderDaysBefore}d), Due Today &amp; Overdue
                </div>
              </div>

              <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px' }}>
                <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Total Financed Receivable</div>
                <div className="mono" style={{ fontSize: '20px', fontWeight: 900, color: 'var(--price-text)', marginTop: '4px' }}>
                  {Money.formatPKR(defaultersPayload.summary?.totalOutstandingReceivableCents || 0)}
                </div>
              </div>
            </div>
          )}

          {/* Dedicated SETTINGS page: Locked Business Type + Defaulter Rules & WhatsApp Templates */}
          {activeSection === 'SETTINGS' && (
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-accent)', borderRadius: '10px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{
                padding: '12px 14px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-surface-elevated)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '8px'
              }}>
                <div>
                  <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--accent-indigo)', textTransform: 'uppercase' }}>
                    Licensed Business Type (Locked by Licensing Authority)
                  </div>
                  <div style={{ fontSize: '14.5px', fontWeight: 800, marginTop: '2px' }}>{lockedBusinessTypeLabel}</div>
                </div>
                <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  Contact the Licensing Authority to reassign business type without data loss.
                </span>
              </div>
              <div style={{ fontSize: '13.5px', fontWeight: 800 }}>Defaulter Escalation Rules &amp; WhatsApp Web Templates</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px' }}>
                <div>
                  <label className="form-label">Grace Period (Days)</label>
                  <input
                    type="number"
                    min="0"
                    className="form-input mono"
                    value={tradeConfig.defaulterSettings.gracePeriodDays}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, defaulterSettings: { ...p.defaulterSettings, gracePeriodDays: Number(e.target.value) || 0 } }))
                    }
                  />
                </div>
                <div>
                  <label className="form-label">Mark Defaulter After (Days Overdue)</label>
                  <input
                    type="number"
                    min="1"
                    className="form-input mono"
                    value={tradeConfig.defaulterSettings.defaulterThresholdDays}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, defaulterSettings: { ...p.defaulterSettings, defaulterThresholdDays: Number(e.target.value) || 15 } }))
                    }
                  />
                </div>
                <div>
                  <label className="form-label">Or Missed Installments Count</label>
                  <input
                    type="number"
                    min="1"
                    className="form-input mono"
                    value={tradeConfig.defaulterSettings.defaulterMissedInstallmentsCount}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, defaulterSettings: { ...p.defaulterSettings, defaulterMissedInstallmentsCount: Number(e.target.value) || 2 } }))
                    }
                  />
                </div>
                <div>
                  <label className="form-label">Pre-Due WhatsApp Alert (Days)</label>
                  <input
                    type="number"
                    min="0"
                    className="form-input mono"
                    value={tradeConfig.defaulterSettings.upcomingReminderDaysBefore}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, defaulterSettings: { ...p.defaulterSettings, upcomingReminderDaysBefore: Number(e.target.value) || 3 } }))
                    }
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={tradeConfig.defaulterSettings.blockNewCreditToDefaulters}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, defaulterSettings: { ...p.defaulterSettings, blockNewCreditToDefaulters: e.target.checked } }))
                    }
                  />
                  <span>Automatically block new installment/credit invoices to active Defaulters</span>
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={tradeConfig.defaulterSettings.lateFeeEnabled}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, defaulterSettings: { ...p.defaulterSettings, lateFeeEnabled: e.target.checked } }))
                    }
                  />
                  <span>Apply Late Payment Surcharge after Grace Period</span>
                </label>

                {tradeConfig.defaulterSettings.lateFeeEnabled && (
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <select
                      className="form-select"
                      style={{ width: '140px', height: '32px', padding: '2px 8px' }}
                      value={tradeConfig.defaulterSettings.lateFeeType}
                      onChange={(e) =>
                        setTradeConfig((p) => ({ ...p, defaulterSettings: { ...p.defaulterSettings, lateFeeType: e.target.value as any } }))
                      }
                    >
                      <option value="FIXED_PKR">Fixed PKR</option>
                      <option value="PERCENTAGE">Percentage (%)</option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      className="form-input mono"
                      style={{ width: '100px', height: '32px' }}
                      value={tradeConfig.defaulterSettings.lateFeeValue}
                      onChange={(e) =>
                        setTradeConfig((p) => ({ ...p, defaulterSettings: { ...p.defaulterSettings, lateFeeValue: Number(e.target.value) || 0 } }))
                      }
                    />
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="form-label">Upcoming / Due Today WhatsApp Template</label>
                  <textarea
                    rows={2}
                    className="form-input"
                    style={{ fontSize: '11.5px' }}
                    value={tradeConfig.defaulterSettings.whatsappUpcomingTemplate}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, defaulterSettings: { ...p.defaulterSettings, whatsappUpcomingTemplate: e.target.value } }))
                    }
                  />
                </div>
                <div>
                  <label className="form-label">Overdue / Defaulter WhatsApp Notice Template</label>
                  <textarea
                    rows={2}
                    className="form-input"
                    style={{ fontSize: '11.5px' }}
                    value={tradeConfig.defaulterSettings.whatsappOverdueTemplate}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, defaulterSettings: { ...p.defaulterSettings, whatsappOverdueTemplate: e.target.value } }))
                    }
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn-primary" onClick={handleSaveTradeConfiguration} disabled={isSavingConfig}>
                  Save Defaulter &amp; WhatsApp Rules
                </button>
              </div>
            </div>
          )}

          {/* 1-Click WhatsApp Web Reminder Dispatch Queue (Dedicated WHATSAPP page) */}
          {activeSection === 'WHATSAPP' && (
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px' }}>
            <div style={{ fontSize: '13px', fontWeight: 800, marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <MessageSquare size={15} color="var(--accent-emerald)" />
              <span>1-Click WhatsApp Web Installment &amp; Defaulter Reminder Queue</span>
            </div>
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Urgency</th>
                    <th>Customer &amp; Phone</th>
                    <th>Invoice / Qist</th>
                    <th>Due Date</th>
                    <th style={{ textAlign: 'right' }}>Due Amount</th>
                    <th>Last Sent</th>
                    <th style={{ textAlign: 'right' }}>WhatsApp Web Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(defaultersPayload.whatsappQueue || []).length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '26px', color: 'var(--text-muted)' }}>
                        All active installment accounts are up to date — no upcoming or overdue reminders right now.
                      </td>
                    </tr>
                  ) : (
                    defaultersPayload.whatsappQueue.map((q: any) => (
                      <tr key={q.scheduleId}>
                        <td>
                          <span
                            className={`badge ${
                              q.urgency === 'DEFAULTER' || q.urgency === 'OVERDUE'
                                ? 'badge-danger'
                                : q.urgency === 'DUE_TODAY'
                                  ? 'badge-warning'
                                  : 'badge-cyan'
                            }`}
                          >
                            {q.urgency} {q.daysFromDue < 0 ? `(${Math.abs(q.daysFromDue)}d late)` : q.daysFromDue === 0 ? '(TODAY)' : `(in ${q.daysFromDue}d)`}
                          </span>
                        </td>
                        <td>
                          <div style={{ fontWeight: 700 }}>{q.customerName}</div>
                          <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{q.customerPhone}</div>
                        </td>
                        <td className="mono" style={{ fontSize: '12px' }}>
                          {q.invoiceNumber} • Qist #{q.sequenceNo}
                        </td>
                        <td className="mono">{q.dueDate}</td>
                        <td className="mono" style={{ textAlign: 'right', fontWeight: 800, color: 'var(--accent-rose)' }}>
                          {Money.formatPKR(q.amountDueCents)}
                        </td>
                        <td style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          {q.lastReminderAt ? `${new Date(q.lastReminderAt).toLocaleDateString()} (${q.reminderCount}×)` : 'Not sent'}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            <button
                              type="button"
                              className="btn-primary"
                              style={{ padding: '5px 10px', fontSize: '11px', background: 'linear-gradient(135deg, #10b981, #059669)', borderColor: '#059669' }}
                              onClick={async () => {
                                await POSBridge.trade.openWhatsAppReminder({
                                  url: q.customerWhatsappUrl,
                                  scheduleId: q.scheduleId,
                                  channel: 'CUSTOMER'
                                });
                                await loadAllTradeData();
                              }}
                            >
                              <Send size={11} /> WhatsApp Customer
                            </button>
                            {q.guarantorWhatsappUrl && (q.urgency === 'DEFAULTER' || q.urgency === 'OVERDUE') && (
                              <button
                                type="button"
                                className="btn-secondary"
                                style={{ padding: '5px 9px', fontSize: '11px', color: 'var(--accent-amber)', borderColor: 'rgba(245, 158, 11, 0.35)' }}
                                onClick={async () => {
                                  await POSBridge.trade.openWhatsAppReminder({
                                    url: q.guarantorWhatsappUrl,
                                    scheduleId: q.scheduleId,
                                    channel: 'GUARANTOR'
                                  });
                                  await loadAllTradeData();
                                }}
                              >
                                Alert Guarantor
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          )}

          {/* Defaulters Watchlist Table (Dedicated DEFAULTERS page) */}
          {activeSection === 'DEFAULTERS' && (
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '10px', padding: '14px' }}>
            <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--accent-rose)', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ShieldAlert size={16} />
              <span>Defaulters &amp; Overdue Accounts Watchlist ({(defaultersPayload.defaulters?.length || 0) + (defaultersPayload.overdueList?.length || 0)})</span>
            </div>
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Customer &amp; CNIC</th>
                    <th>Guarantor (Zamin)</th>
                    <th>Contract</th>
                    <th style={{ textAlign: 'right' }}>Overdue PKR</th>
                    <th style={{ textAlign: 'right' }}>Total Balance</th>
                    <th>Days Late</th>
                    <th>Promise / Recovery Note</th>
                    <th style={{ textAlign: 'right' }}>Manage</th>
                  </tr>
                </thead>
                <tbody>
                  {[...(defaultersPayload.defaulters || []), ...(defaultersPayload.overdueList || [])].length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '26px', color: 'var(--text-muted)' }}>
                        Zero defaulters or overdue accounts.
                      </td>
                    </tr>
                  ) : (
                    [...(defaultersPayload.defaulters || []), ...(defaultersPayload.overdueList || [])].map((d: any) => (
                      <tr key={d.id}>
                        <td>
                          <div style={{ fontWeight: 800 }}>{d.customerName} {d.isBlacklisted ? <span className="badge badge-danger">BLACKLISTED</span> : null}</div>
                          <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{d.customerPhone} {d.customerCnic ? `• ${d.customerCnic}` : ''}</div>
                        </td>
                        <td style={{ fontSize: '11.5px' }}>
                          {d.guarantor1?.name ? (
                            <>
                              <div style={{ fontWeight: 700 }}>{d.guarantor1.name}</div>
                              <div className="mono" style={{ color: 'var(--text-muted)' }}>{d.guarantor1.phone}</div>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="mono">{d.contractNumber}<br/><span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>{d.invoiceNumber}</span></td>
                        <td className="mono" style={{ textAlign: 'right', fontWeight: 800, color: 'var(--accent-rose)' }}>{Money.formatPKR(d.overdueAmountCents)}</td>
                        <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>{Money.formatPKR(d.remainingBalanceCents)}</td>
                        <td className="mono" style={{ fontWeight: 800, color: 'var(--accent-rose)' }}>{d.maxDaysOverdue}d ({d.overdueInstallmentsCount} missed)</td>
                        <td style={{ fontSize: '11.5px' }}>
                          {d.promisedPaymentDate && <div className="mono" style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>Promised: {d.promisedPaymentDate}</div>}
                          <div>{d.recoveryNotes || '—'}</div>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '5px 10px', fontSize: '11px' }}
                            onClick={() => {
                              setEditingRecoveryContract(d);
                              setRecoveryNoteInput(d.recoveryNotes || '');
                              setPromisedDateInput(d.promisedPaymentDate || '');
                              setBlacklistToggle(Boolean(d.isBlacklisted));
                            }}
                          >
                            Log Follow-Up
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
        </div>
      )}

      {/* ========================================================================
          SECTION 8: DEDICATED INVOICE SEAL VERIFICATION & ADMIN REFUND WORKSPACE
          ======================================================================== */}
      {activeSection === 'SEAL_VERIFIER' && (() => {
        const d = verifyResult?.dossier;
        const dossierItems: any[] = d?.items || [];
        const selectedRefundLines = dossierItems.filter(
          (it) => refundSelectionMap[it.saleItemId]?.selected && Number(refundSelectionMap[it.saleItemId]?.quantity || 0) > 0
        );
        const autoSelectedRefundCents = selectedRefundLines.reduce((sum, it) => {
          const qty = Math.min(Number(it.remainingRefundableQty || 0), Number(refundSelectionMap[it.saleItemId]?.quantity || 0));
          const unitNet = Number(it.totalCents || 0) / Math.max(0.0001, Number(it.quantity || 1));
          return sum + Math.round(unitNet * qty);
        }, 0);
        const selectedContainsNoWarranty = selectedRefundLines.some((it) => !it.warrantySelected);
        const selectedContainsExpiredWarranty = selectedRefundLines.some((it) => it.warrantyStatus === 'EXPIRED');
        const allDossierStickerUnits: WarrantyStickerUnitItem[] = dossierItems.flatMap((it: any) =>
          (it.units || []).map((u: any) => ({
            unitId: u.unitId,
            productName: it.name,
            unitCode: u.unitCode || null,
            unitBarcode: u.unitBarcode || null,
            serialNumber: u.serialNumber || null,
            invoiceNumber: d?.invoiceNumber || null,
            warrantyDays: Number(it.warrantyDays || 0),
            warrantyExpiresAt: it.warrantyExpiresAt || null,
            soldAt: d?.issuedAt || null
          }))
        );
        const selectedNeedsPhysicalDeviceCheck = selectedRefundLines.some((it: any) => {
          const soldUnits = (it.units || []).filter((u: any) => u.status === 'SOLD');
          if (soldUnits.length === 0) return false;
          const needed = Math.min(soldUnits.length, Math.max(1, Math.round(Number(refundSelectionMap[it.saleItemId]?.quantity || 0))));
          const verifiedCount = soldUnits.filter((u: any) =>
            verifiedDeviceUnitsOnSale.some((v) => v.unitId === u.unitId)
          ).length;
          return verifiedCount < needed;
        });

        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', flex: 1, overflowY: 'auto', maxWidth: '1160px' }}>
            {/* Top Scan & Lookup Card */}
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-accent)', borderRadius: '12px', padding: '18px 20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <ShieldCheck size={22} color="var(--accent-emerald)" />
                  <div>
                    <div style={{ fontSize: '15px', fontWeight: 800 }}>Scan Paper Invoice QR or 1D Seal Barcode</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                      Point your USB/Bluetooth 1D or 2D scanner at the invoice seal — full invoice details, warranty status, and Admin refund eligibility load automatically.
                    </div>
                  </div>
                </div>
                <span style={{
                  padding: '4px 10px',
                  borderRadius: '999px',
                  fontSize: '11px',
                  fontWeight: 800,
                  backgroundColor: 'rgba(16, 185, 129, 0.14)',
                  color: 'var(--accent-emerald)',
                  border: '1px solid rgba(16, 185, 129, 0.35)'
                }}>
                  Scanner Gun Ready
                </span>
              </div>

              <form onSubmit={handleRunInvoiceVerification} style={{ display: 'flex', gap: '10px' }}>
                <input
                  type="text"
                  className="form-input mono"
                  style={{ flex: 1, fontSize: '13.5px' }}
                  placeholder="Scan Invoice QR / 1D Seal Barcode, Laptop Warranty Sticker (27...), or type SIG-... / INV-..."
                  value={verifyQuery}
                  onChange={(e) => setVerifyQuery(e.target.value)}
                  autoFocus
                  required
                />
                <button type="submit" className="btn-primary" style={{ padding: '0 22px' }}>Verify Seal</button>
              </form>

              {/* Forged / Invalid Result Banner (excluding legitimately signed & refunded store invoices) */}
              {verifyResult && !verifyResult.isAuthentic && !verifyResult.isVoidedOrRefunded && (
                <div
                  style={{
                    marginTop: '14px',
                    padding: '16px',
                    borderRadius: '10px',
                    backgroundColor: 'rgba(239, 68, 68, 0.12)',
                    border: '1.5px solid var(--accent-rose)'
                  }}
                >
                  <div style={{ fontWeight: 900, fontSize: '14px', color: 'var(--accent-rose)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <XCircle size={18} />
                    <span>FORGED, TAMPERED, OR UNRECOGNIZED DOCUMENT</span>
                  </div>
                  <div style={{ fontSize: '12.5px', marginTop: '8px', color: 'var(--accent-rose)' }}>{verifyResult.reason}</div>
                </div>
              )}
            </div>

            {/* Full Verified Document & Warranty Dossier */}
            {(verifyResult?.isAuthentic || verifyResult?.isVoidedOrRefunded) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {/* 1. Cryptographic Authenticity + Status Banner */}
                <div
                  style={{
                    padding: '16px 18px',
                    borderRadius: '12px',
                    backgroundColor: verifyResult.isVoidedOrRefunded
                      ? 'rgba(245, 158, 11, 0.12)'
                      : 'rgba(16, 185, 129, 0.12)',
                    border: `1.5px solid ${verifyResult.isVoidedOrRefunded ? 'var(--accent-amber)' : 'var(--accent-emerald)'}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '12px'
                  }}
                >
                  <div>
                    <div
                      style={{
                        fontWeight: 900,
                        fontSize: '14.5px',
                        color: verifyResult.isVoidedOrRefunded ? 'var(--accent-amber)' : 'var(--accent-emerald)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        flexWrap: 'wrap'
                      }}
                    >
                      <CheckCircle2 size={19} />
                      <span>AUTHENTIC ED25519 SIGNED DOCUMENT ({verifyResult.sealCode})</span>
                      <span
                        style={{
                          padding: '3px 9px',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: 900,
                          backgroundColor:
                            d?.saleStatus === 'REFUNDED'
                              ? 'rgba(239, 68, 68, 0.18)'
                              : d?.saleStatus === 'PARTIALLY_REFUNDED'
                                ? 'rgba(245, 158, 11, 0.2)'
                                : 'rgba(16, 185, 129, 0.2)',
                          color:
                            d?.saleStatus === 'REFUNDED'
                              ? 'var(--accent-rose)'
                              : d?.saleStatus === 'PARTIALLY_REFUNDED'
                                ? 'var(--accent-amber)'
                                : 'var(--accent-emerald)'
                        }}
                      >
                        {d?.saleStatus || verifyResult.localRecordStatus || 'VERIFIED'}
                      </span>
                    </div>
                    <div className="mono" style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                      Key: {verifyResult.payload?.kid || d?.signatureMeta?.keyId || 'Store Key'} • Chain Hash: {verifyResult.chainHash || '—'} • SHA-256: {(verifyResult.payloadSha256 || '').slice(0, 24)}...
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {allDossierStickerUnits.length > 0 && (
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{
                          fontSize: '12px',
                          padding: '7px 12px',
                          color: 'var(--accent-indigo)',
                          borderColor: 'rgba(99, 102, 241, 0.4)',
                          fontWeight: 800
                        }}
                        onClick={() => setSealStickerModalUnits(allDossierStickerUnits)}
                      >
                        <Barcode size={13} />
                        <span>Print Warranty Stickers ({allDossierStickerUnits.length})</span>
                      </button>
                    )}
                    {d && (
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ fontSize: '12px', padding: '7px 12px' }}
                        onClick={handleOpenVerifiedInvoiceA4}
                      >
                        <Printer size={13} />
                        <span>View / Reprint Signed A4</span>
                      </button>
                    )}
                    {isAdminUser && d?.canAdminRefund && (
                      <button
                        type="button"
                        className="btn-primary"
                        style={{
                          fontSize: '12px',
                          padding: '7px 14px',
                          background: showSealRefundPanel
                            ? 'var(--bg-surface-elevated)'
                            : 'linear-gradient(135deg, #ef4444, #dc2626)',
                          borderColor: showSealRefundPanel ? 'var(--border-subtle)' : '#dc2626',
                          color: showSealRefundPanel ? 'var(--text-primary)' : '#ffffff'
                        }}
                        onClick={() => setShowSealRefundPanel((v) => !v)}
                      >
                        <RotateCcw size={13} />
                        <span>{showSealRefundPanel ? 'Close Refund Panel' : 'Process Admin Return / Refund'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* 2. Prominent No-Warranty Alert Banner (Shown immediately when any item on the bill had 0 Days Warranty!) */}
                {d?.anyNoWarranty && (
                  <div
                    style={{
                      padding: '12px 16px',
                      borderRadius: '10px',
                      backgroundColor: 'rgba(245, 158, 11, 0.13)',
                      border: '1.5px solid rgba(245, 158, 11, 0.45)',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '10px'
                    }}
                  >
                    <AlertTriangle size={19} color="var(--accent-amber)" style={{ flexShrink: 0, marginTop: '1px' }} />
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 900, color: 'var(--accent-amber)' }}>
                        NO WARRANTY SELECTED DURING BILL GENERATION
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        {d.allNoWarranty
                          ? 'Every item on this invoice was billed with 0 Days Warranty (Sold Without Warranty).'
                          : 'One or more items on this invoice were billed with 0 Days Warranty (Sold Without Warranty).'}{' '}
                        {isAdminUser
                          ? 'As Administrator, you can review the item line(s) below and either decline the return or authorize an Admin Exception Refund.'
                          : 'Please escalate to an Administrator if the customer is requesting a return or refund.'}
                      </div>
                    </div>
                  </div>
                )}

                {/* 2b. Physical Device Warranty Sticker & Serial Match Scanner (Proves customer brought the EXACT laptop sold on this bill!) */}
                {d?.docKind === 'SALE' && d?.saleId && allDossierStickerUnits.length > 0 && (
                  <div
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: '1.5px solid var(--border-accent)',
                      borderRadius: '11px',
                      padding: '14px 16px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Barcode size={18} color="var(--accent-indigo)" />
                        <div>
                          <div style={{ fontSize: '13.5px', fontWeight: 900, color: 'var(--text-primary)' }}>
                            Step 2 — Verify Physical Laptop / Device Warranty Sticker
                          </div>
                          <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                            Scan the &ldquo;DO NOT REMOVE&rdquo; warranty barcode sticker attached to the customer&rsquo;s laptop (or enter its Mfr S/N) to confirm it is the exact device sold on {d.invoiceNumber}.
                          </div>
                        </div>
                      </div>
                      <span
                        style={{
                          padding: '3px 10px',
                          borderRadius: '999px',
                          fontSize: '11px',
                          fontWeight: 800,
                          backgroundColor:
                            verifiedDeviceUnitsOnSale.length > 0
                              ? 'rgba(16, 185, 129, 0.16)'
                              : 'rgba(245, 158, 11, 0.16)',
                          color:
                            verifiedDeviceUnitsOnSale.length > 0
                              ? 'var(--accent-emerald)'
                              : 'var(--accent-amber)'
                        }}
                      >
                        {verifiedDeviceUnitsOnSale.length} / {allDossierStickerUnits.filter((u) => {
                          const matchingLine = dossierItems.find((li: any) => (li.units || []).some((lu: any) => lu.unitId === u.unitId && lu.status === 'SOLD'));
                          return Boolean(matchingLine);
                        }).length || allDossierStickerUnits.length}{' '}
                        Physical Device(s) Verified
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input
                        type="text"
                        className="form-input mono"
                        style={{ flex: 1, fontSize: '12.5px' }}
                        placeholder="Scan laptop warranty sticker barcode (27...) or type UNT-... / Manufacturer S/N..."
                        value={sealDeviceScanInput}
                        onChange={(e) => setSealDeviceScanInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleScanPhysicalDeviceForVerification(sealDeviceScanInput, d.saleId);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => handleScanPhysicalDeviceForVerification(sealDeviceScanInput, d.saleId)}
                      >
                        Check Physical Device
                      </button>
                    </div>

                    {deviceCheckBanner && (
                      <div
                        style={{
                          padding: '10px 14px',
                          borderRadius: '8px',
                          backgroundColor: deviceCheckBanner.matched
                            ? 'rgba(16, 185, 129, 0.14)'
                            : 'rgba(239, 68, 68, 0.14)',
                          border: `1.5px solid ${deviceCheckBanner.matched ? 'var(--accent-emerald)' : 'var(--accent-rose)'}`,
                          color: deviceCheckBanner.matched ? 'var(--accent-emerald)' : 'var(--accent-rose)',
                          fontSize: '12px',
                          fontWeight: 800,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px'
                        }}
                      >
                        {deviceCheckBanner.matched ? <CheckCircle2 size={16} /> : <ShieldAlert size={16} />}
                        <span>{deviceCheckBanner.message}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* 3. Full 4-Column Invoice Metadata Grid */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(245px, 1fr))', gap: '12px' }}>
                  {/* Card A: Document & Timestamp */}
                  <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px' }}>
                    <div style={{ fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase', color: 'var(--text-muted)', letterSpacing: '0.05em', marginBottom: '8px' }}>
                      Invoice &amp; Sale Record
                    </div>
                    <div className="mono" style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-primary)' }}>
                      {d?.invoiceNumber || verifyResult.payload?.inv}
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <div>
                        <strong>Issued:</strong>{' '}
                        {d?.issuedAt || verifyResult.payload?.iat
                          ? new Date(d?.issuedAt || verifyResult.payload?.iat).toLocaleString('en-PK')
                          : '—'}
                      </div>
                      <div><strong>Type:</strong> <span className="mono">{d?.documentType || verifyResult.payload?.dt || 'INVOICE'}</span></div>
                      <div><strong>Terminal:</strong> <span className="mono">{d?.originTerminalId || d?.registerId || 'LOCAL'}</span></div>
                      {d?.notes && <div><strong>Remarks:</strong> {d.notes}</div>}
                    </div>
                  </div>

                  {/* Card B: Customer Details */}
                  <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px' }}>
                    <div style={{ fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase', color: 'var(--text-muted)', letterSpacing: '0.05em', marginBottom: '8px' }}>
                      Customer Profile
                    </div>
                    <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)' }}>
                      {d?.customerName || verifyResult.payload?.cn || 'Walk-in Customer'}
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <div><strong>Phone:</strong> <span className="mono">{d?.customerPhone || 'Not recorded'}</span></div>
                      <div><strong>CNIC:</strong> <span className="mono">{d?.customerCnic || 'Not recorded'}</span></div>
                      {d?.customerAddress && <div><strong>Address:</strong> {d.customerAddress}</div>}
                    </div>
                  </div>

                  {/* Card C: Staff & Counter Attribution */}
                  <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px' }}>
                    <div style={{ fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase', color: 'var(--text-muted)', letterSpacing: '0.05em', marginBottom: '8px' }}>
                      Staff Attribution
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                      <div>
                        <strong>Salesman:</strong>{' '}
                        <span style={{ color: 'var(--text-primary)', fontWeight: 700 }}>
                          {d?.salesmanName || 'Direct Counter Sale'}
                        </span>
                      </div>
                      <div>
                        <strong>Cashier / Billed By:</strong>{' '}
                        <span style={{ color: 'var(--text-primary)', fontWeight: 700 }}>
                          {d?.cashierName || 'Authorized Operator'}
                        </span>
                      </div>
                      {d?.draftNumber && (
                        <div>
                          <strong>Counter Draft #:</strong> <span className="mono">{d.draftNumber}</span>
                        </div>
                      )}
                      <div>
                        <strong>Payment Channel:</strong>{' '}
                        <span className="mono">
                          {(d?.payments || []).length > 0
                            ? d.payments.map((p: any) => `${p.method}${p.referenceNumber ? ` (${p.referenceNumber})` : ''}`).join(', ')
                            : 'Recorded in Ledger'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Card D: Financial Breakdown */}
                  <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px' }}>
                    <div style={{ fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase', color: 'var(--text-muted)', letterSpacing: '0.05em', marginBottom: '8px' }}>
                      Financial Breakdown
                    </div>
                    <div style={{ fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Subtotal:</span>
                        <span className="mono">{Money.formatPKR(d?.subtotalCents ?? verifyResult.payload?.sub ?? 0)}</span>
                      </div>
                      {(d?.discountCents || verifyResult.payload?.dsc) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--accent-amber)' }}>
                          <span>Discount:</span>
                          <span className="mono">- {Money.formatPKR(d?.discountCents ?? verifyResult.payload?.dsc ?? 0)}</span>
                        </div>
                      )}
                      {(d?.taxCents || verifyResult.payload?.tax) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: 'var(--text-muted)' }}>Tax:</span>
                          <span className="mono">{Money.formatPKR(d?.taxCents ?? verifyResult.payload?.tax ?? 0)}</span>
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, fontSize: '13.5px', borderTop: '1px solid var(--border-subtle)', paddingTop: '4px', marginTop: '2px' }}>
                        <span>Grand Total:</span>
                        <span className="mono" style={{ color: 'var(--price-text)' }}>
                          {Money.formatPKR(d?.totalCents ?? verifyResult.payload?.tot ?? 0)}
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px' }}>
                        <span style={{ color: 'var(--text-muted)' }}>Paid / Balance Due:</span>
                        <span className="mono">
                          {Money.formatPKR(d?.paidCents ?? verifyResult.payload?.pd ?? 0)} / {Money.formatPKR(d?.balanceDueCents ?? verifyResult.payload?.due ?? 0)}
                        </span>
                      </div>
                      {Number(d?.totalRefundedCents || 0) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', fontWeight: 800, color: 'var(--accent-rose)' }}>
                          <span>Refunded to Customer:</span>
                          <span className="mono">{Money.formatPKR(d.totalRefundedCents)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 4. Complete Signed Line Items, Specs, Serial/Unit Barcodes & Warranty Table */}
                <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px' }}>
                  <div style={{ fontSize: '13px', fontWeight: 800, marginBottom: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Signed Line Items, Serials &amp; Warranty Eligibility ({dossierItems.length})</span>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      Tamper-checked against Ed25519 item commitment hash ({verifyResult.payload?.ih || 'verified'})
                    </span>
                  </div>
                  <div className="table-container">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Product &amp; Hardware Specifications</th>
                          <th>Unit Code / Barcode / S/N</th>
                          <th style={{ textAlign: 'center' }}>Qty &amp; Return State</th>
                          <th>Warranty Status on Bill</th>
                          <th style={{ textAlign: 'right' }}>Unit Price</th>
                          <th style={{ textAlign: 'right' }}>Line Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dossierItems.map((it: any) => (
                          <tr key={it.saleItemId}>
                            <td>
                              <div style={{ fontWeight: 800, fontSize: '12.5px' }}>{it.name}</div>
                              <div className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                                {it.sku ? `SKU: ${it.sku}` : ''}{it.modelNumber ? ` • Model: ${it.modelNumber}` : ''}
                              </div>
                              {it.technicalSpecs && (
                                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '3px' }}>
                                  {it.technicalSpecs}
                                </div>
                              )}
                            </td>
                            <td>
                              {(it.units || []).length > 0 ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                  {it.units.map((u: any) => {
                                    const isPhysicallyMatched = verifiedDeviceUnitsOnSale.some((v) => v.unitId === u.unitId);
                                    return (
                                      <div
                                        key={u.unitId}
                                        className="mono"
                                        style={{
                                          fontSize: '10.5px',
                                          padding: '4px 7px',
                                          borderRadius: '6px',
                                          backgroundColor: isPhysicallyMatched
                                            ? 'rgba(16, 185, 129, 0.14)'
                                            : 'var(--bg-surface-elevated)',
                                          border: isPhysicallyMatched
                                            ? '1.5px solid var(--accent-emerald)'
                                            : '1px solid var(--border-subtle)',
                                          display: 'flex',
                                          justifyContent: 'space-between',
                                          alignItems: 'center',
                                          gap: '6px',
                                          flexWrap: 'wrap'
                                        }}
                                      >
                                        <div>
                                          <strong>{u.unitCode || 'UNIT'}</strong>
                                          {u.unitBarcode ? ` • Sticker: ${u.unitBarcode}` : ''}
                                          {` • S/N: ${u.serialNumber}`}
                                          <span
                                            style={{
                                              marginLeft: '6px',
                                              fontWeight: 800,
                                              color: isPhysicallyMatched
                                                ? 'var(--accent-emerald)'
                                                : u.status === 'SOLD'
                                                  ? 'var(--accent-indigo)'
                                                  : 'var(--accent-amber)'
                                            }}
                                          >
                                            {isPhysicallyMatched ? '[VERIFIED SAME DEVICE]' : `[${u.status}]`}
                                          </span>
                                        </div>
                                        <button
                                          type="button"
                                          className="btn-secondary"
                                          style={{ padding: '2px 6px', fontSize: '10px' }}
                                          title="Print tamper-warning warranty sticker(s) for this device"
                                          onClick={() =>
                                            setSealStickerModalUnits([
                                              {
                                                unitId: u.unitId,
                                                productName: it.name,
                                                unitCode: u.unitCode || null,
                                                unitBarcode: u.unitBarcode || null,
                                                serialNumber: u.serialNumber || null,
                                                invoiceNumber: d?.invoiceNumber || null,
                                                warrantyDays: Number(it.warrantyDays || 0),
                                                warrantyExpiresAt: it.warrantyExpiresAt || null,
                                                soldAt: d?.issuedAt || null
                                              }
                                            ])
                                          }
                                        >
                                          <Printer size={10} /> Sticker
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : it.serialNumberText ? (
                                <span className="mono" style={{ fontSize: '11px' }}>S/N: {it.serialNumberText}</span>
                              ) : (
                                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Non-serialized / Standard Qty</span>
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <div className="mono" style={{ fontWeight: 800 }}>
                                {it.quantity} {it.unit || 'PC'}
                              </div>
                              {Number(it.refundedQty || 0) > 0 && (
                                <div style={{ fontSize: '10.5px', fontWeight: 800, color: 'var(--accent-rose)', marginTop: '2px' }}>
                                  Returned: {it.refundedQty}
                                  {it.lastReturnDisposition ? ` (${it.lastReturnDisposition.replace(/_/g, ' ')})` : ''}
                                </div>
                              )}
                            </td>
                            <td>
                              {it.warrantyStatus === 'NO_WARRANTY' ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    fontSize: '11px',
                                    fontWeight: 800,
                                    backgroundColor: 'rgba(245, 158, 11, 0.16)',
                                    color: 'var(--accent-amber)',
                                    border: '1px solid rgba(245, 158, 11, 0.4)'
                                  }}
                                >
                                  <AlertTriangle size={12} />
                                  <span>NO WARRANTY ON BILL (0 Days)</span>
                                </span>
                              ) : it.warrantyStatus === 'ACTIVE' ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    fontSize: '11px',
                                    fontWeight: 800,
                                    backgroundColor: 'rgba(16, 185, 129, 0.15)',
                                    color: 'var(--accent-emerald)',
                                    border: '1px solid rgba(16, 185, 129, 0.35)'
                                  }}
                                >
                                  <ShieldCheck size={12} />
                                  <span>{it.warrantyLabel}</span>
                                </span>
                              ) : (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    fontSize: '11px',
                                    fontWeight: 800,
                                    backgroundColor: 'rgba(239, 68, 68, 0.15)',
                                    color: 'var(--accent-rose)',
                                    border: '1px solid rgba(239, 68, 68, 0.35)'
                                  }}
                                >
                                  <Clock size={12} />
                                  <span>{it.warrantyLabel}</span>
                                </span>
                              )}
                            </td>
                            <td className="mono" style={{ textAlign: 'right' }}>
                              {Money.formatPKR(it.unitPriceCents)}
                            </td>
                            <td className="mono" style={{ textAlign: 'right', fontWeight: 800 }}>
                              {Money.formatPKR(it.totalCents)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 5. Prior Refund / Return Audit Trail (if any refunds have occurred on this invoice) */}
                {Array.isArray(d?.refundHistory) && d.refundHistory.length > 0 && (
                  <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '10px', padding: '14px' }}>
                    <div style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--accent-rose)', marginBottom: '8px' }}>
                      Recorded Admin Refund &amp; Return Audit History ({d.refundHistory.length})
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {d.refundHistory.map((rh: any) => (
                        <div
                          key={rh.refundId}
                          style={{
                            padding: '8px 12px',
                            borderRadius: '7px',
                            backgroundColor: 'var(--bg-surface-elevated)',
                            border: '1px solid var(--border-subtle)',
                            fontSize: '11.5px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '8px'
                          }}
                        >
                          <div>
                            <strong className="mono">{Money.formatPKR(rh.totalRefundCents)}</strong> via <strong>{rh.refundMethod}</strong> • Reason: <strong>{rh.reason}</strong>
                            {rh.noWarrantyOverrideUsed && (
                              <span style={{ marginLeft: '8px', color: 'var(--accent-amber)', fontWeight: 800 }}>
                                [Admin No-Warranty Override]
                              </span>
                            )}
                          </div>
                          <div style={{ color: 'var(--text-muted)' }}>
                            By {rh.refundedByName} • {new Date(rh.refundedAt).toLocaleString('en-PK')}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 6. Role-Gated Refund & Stock Disposition Section */}
                {d?.docKind === 'SALE' && !d.canAdminRefund && (
                  <div
                    style={{
                      padding: '12px 16px',
                      borderRadius: '10px',
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: '12px',
                      fontWeight: 700,
                      color: 'var(--text-muted)'
                    }}
                  >
                    This invoice has already been fully refunded — no remaining refundable items.
                  </div>
                )}

                {d?.canAdminRefund && !isAdminUser && (
                  <div
                    style={{
                      padding: '12px 16px',
                      borderRadius: '10px',
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border-subtle)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      fontSize: '12px',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    <Lock size={16} color="var(--accent-amber)" />
                    <span>
                      <strong>Admin Authorization Required for Refunds:</strong> Cashiers and Salesmen can verify invoice authenticity and check warranty dates here, while only an <strong>Administrator</strong> account can approve returns and decide stock placement.
                    </span>
                  </div>
                )}

                {isAdminUser && d?.canAdminRefund && showSealRefundPanel && (
                  <form
                    onSubmit={handleExecuteAdminVerifiedRefund}
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: '1.5px solid rgba(239, 68, 68, 0.45)',
                      borderRadius: '12px',
                      padding: '16px 18px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <div style={{ fontSize: '14px', fontWeight: 900, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <RotateCcw size={16} color="var(--accent-rose)" />
                        <span>Admin Verified Invoice Return &amp; Refund</span>
                      </div>
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        Select returned item(s) and choose whether to put them In Stock (backroom), On Display, or Under Repair
                      </span>
                    </div>

                    {/* Per-item selection, return qty, and post-return placement */}
                    <div className="table-container">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th style={{ width: '42px' }}>Return</th>
                            <th>Item &amp; Bill Warranty</th>
                            <th style={{ width: '110px' }}>Return Qty</th>
                            <th style={{ width: '310px' }}>Where to Put Returned Item (Placement)</th>
                            <th style={{ textAlign: 'right', width: '130px' }}>Line Refund</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dossierItems.map((it: any) => {
                            const rem = Number(it.remainingRefundableQty || 0);
                            const sel = refundSelectionMap[it.saleItemId] || {
                              selected: false,
                              quantity: 0,
                              disposition: 'IN_STOCK' as const
                            };
                            const unitNet = Number(it.totalCents || 0) / Math.max(0.0001, Number(it.quantity || 1));
                            const estLineRefund = sel.selected ? Math.round(unitNet * Math.min(rem, Number(sel.quantity || 0))) : 0;

                            return (
                              <tr key={`ref_${it.saleItemId}`} style={{ opacity: rem <= 0 ? 0.5 : 1 }}>
                                <td style={{ textAlign: 'center' }}>
                                  <input
                                    type="checkbox"
                                    disabled={rem <= 0}
                                    checked={Boolean(sel.selected && rem > 0)}
                                    onChange={(e) =>
                                      setRefundSelectionMap((prev) => ({
                                        ...prev,
                                        [it.saleItemId]: {
                                          ...sel,
                                          selected: e.target.checked,
                                          quantity: e.target.checked ? (sel.quantity > 0 ? sel.quantity : rem) : 0
                                        }
                                      }))
                                    }
                                  />
                                </td>
                                <td>
                                  <div style={{ fontWeight: 800, fontSize: '12.5px' }}>{it.name}</div>
                                  <div style={{ fontSize: '11px', color: !it.warrantySelected ? 'var(--accent-amber)' : 'var(--text-muted)', fontWeight: !it.warrantySelected ? 800 : 500 }}>
                                    {it.warrantyLabel} • Max refundable: {rem}
                                  </div>
                                </td>
                                <td>
                                  <input
                                    type="number"
                                    min="0"
                                    max={rem}
                                    step="1"
                                    disabled={rem <= 0 || !sel.selected}
                                    className="form-input mono"
                                    style={{ height: '30px', padding: '2px 8px' }}
                                    value={sel.quantity}
                                    onChange={(e) =>
                                      setRefundSelectionMap((prev) => ({
                                        ...prev,
                                        [it.saleItemId]: {
                                          ...sel,
                                          quantity: Math.min(rem, Math.max(0, Number(e.target.value) || 0))
                                        }
                                      }))
                                    }
                                  />
                                </td>
                                <td>
                                  <select
                                    className="form-select"
                                    disabled={rem <= 0 || !sel.selected}
                                    style={{ height: '32px', fontSize: '11.5px' }}
                                    value={sel.disposition}
                                    onChange={(e) =>
                                      setRefundSelectionMap((prev) => ({
                                        ...prev,
                                        [it.saleItemId]: {
                                          ...sel,
                                          disposition: e.target.value as any
                                        }
                                      }))
                                    }
                                  >
                                    <option value="IN_STOCK">In Stock (Backroom — prepare later, hidden from Salesmen)</option>
                                    <option value="ON_DISPLAY">On Display (Showroom — immediately ready for Salesmen)</option>
                                    <option value="UNDER_REPAIR">Under Repair (Faulty — do NOT add to sellable stock)</option>
                                    <option value="RETURNED">Returned / Quarantine (Do NOT restock)</option>
                                  </select>
                                </td>
                                <td className="mono" style={{ textAlign: 'right', fontWeight: 800 }}>
                                  {Money.formatPKR(estLineRefund)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Physical Device Verification Guard Inside Admin Refund Panel */}
                    {selectedNeedsPhysicalDeviceCheck && (
                      <div
                        style={{
                          padding: '11px 14px',
                          borderRadius: '9px',
                          backgroundColor: 'rgba(239, 68, 68, 0.12)',
                          border: '1.5px solid rgba(239, 68, 68, 0.45)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px'
                        }}
                      >
                        <div style={{ fontSize: '12.5px', fontWeight: 900, color: 'var(--accent-rose)', display: 'flex', alignItems: 'center', gap: '7px' }}>
                          <ShieldAlert size={16} />
                          <span>PHYSICAL DEVICE STICKER NOT YET SCANNED</span>
                        </div>
                        <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                          Scan the warranty barcode sticker on the laptop in the <strong>Step 2 — Verify Physical Laptop / Device Warranty Sticker</strong> box above to confirm the customer brought back the exact same device. If the customer&rsquo;s sticker was torn or removed and you inspected the BIOS/motherboard serial manually, use the Admin Override below:
                        </div>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 800, color: 'var(--accent-rose)', cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={sealMissingStickerOverride}
                            onChange={(e) => setSealMissingStickerOverride(e.target.checked)}
                          />
                          <span>
                            Sticker Damaged / Missing — Admin Physical Chassis / BIOS Serial Inspection Override
                          </span>
                        </label>
                        {sealMissingStickerOverride && (
                          <input
                            type="text"
                            className="form-input mono"
                            style={{ fontSize: '12px' }}
                            placeholder="Required: Enter inspected BIOS / motherboard / chassis serial & tamper note..."
                            value={sealManualChassisSerialNote}
                            onChange={(e) => setSealManualChassisSerialNote(e.target.value)}
                          />
                        )}
                      </div>
                    )}

                    {/* Explicit Admin Override Checkbox when refunding an item billed with No Warranty (0 days) or Expired Warranty */}
                    {(selectedContainsNoWarranty || selectedContainsExpiredWarranty) && (
                      <label
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          backgroundColor: 'rgba(245, 158, 11, 0.14)',
                          border: '1px solid rgba(245, 158, 11, 0.45)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '9px',
                          cursor: 'pointer',
                          fontSize: '12px',
                          fontWeight: 800,
                          color: 'var(--accent-amber)'
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={sealNoWarrantyOverride}
                          onChange={(e) => setSealNoWarrantyOverride(e.target.checked)}
                        />
                        <span>
                          {selectedContainsNoWarranty
                            ? 'Admin Override Confirmation: No warranty (0 Days) was selected during bill generation — I explicitly authorize an exception refund for this invoice.'
                            : 'Admin Override Confirmation: Warranty period has expired — I explicitly authorize an exception refund.'}
                        </span>
                      </label>
                    )}

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.6fr', gap: '10px' }}>
                      <div>
                        <label className="form-label">Refund Payout Method</label>
                        <select
                          className="form-select"
                          value={sealRefundMethod}
                          onChange={(e) => setSealRefundMethod(e.target.value as any)}
                        >
                          <option value="CASH">Cash Payout</option>
                          <option value="BANK_TRANSFER">Bank Transfer</option>
                          <option value="RAAST">Raast Instant</option>
                          <option value="STORE_CREDIT">Customer Khata / Store Credit</option>
                        </select>
                      </div>
                      <div>
                        <label className="form-label">
                          Refund Amount (PKR) — Auto: {Money.toRupees(autoSelectedRefundCents).toLocaleString()}
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          className="form-input mono"
                          placeholder={String(Money.toRupees(autoSelectedRefundCents))}
                          value={sealRefundCustomAmountRupees}
                          onChange={(e) => setSealRefundCustomAmountRupees(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="form-label">Refund / Return Reason (Required) *</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="e.g. Display issue / Customer return approved by Admin..."
                          value={sealRefundReason}
                          onChange={(e) => setSealRefundReason(e.target.value)}
                          required
                        />
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setShowSealRefundPanel(false)}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="btn-primary"
                        disabled={isSubmittingSealRefund || selectedRefundLines.length === 0}
                        style={{
                          background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                          borderColor: '#dc2626',
                          fontWeight: 800,
                          padding: '9px 18px'
                        }}
                      >
                        <RotateCcw size={14} />
                        <span>
                          {isSubmittingSealRefund
                            ? 'Processing Refund...'
                            : `Confirm Admin Refund (${
                                sealRefundCustomAmountRupees.trim() !== ''
                                  ? `PKR ${Number(sealRefundCustomAmountRupees || 0).toLocaleString()}`
                                  : Money.formatPKR(autoSelectedRefundCents)
                              })`}
                        </span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* ========================================================================
          SECTION 9: DEDICATED A4 / A5 PAPER INVOICE DESIGNER PAGE
          ======================================================================== */}
      {activeSection === 'INVOICE_DESIGNER' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.15fr', gap: '16px', flex: 1, overflowY: 'auto' }}>
          {/* Left Column: Paper Designer Controls */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Paper Invoice Studio Controls */}
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ fontSize: '13.5px', fontWeight: 800 }}>A4 / A5 Paper Invoice Studio Designer</div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr 0.7fr', gap: '8px' }}>
                <div>
                  <label className="form-label">Paper Size</label>
                  <select
                    className="form-select"
                    value={tradeConfig.paperInvoiceConfig.paperSize}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, paperSize: e.target.value as any } }))
                    }
                  >
                    <option value="A4">A4 Full Sheet (210 × 297 mm)</option>
                    <option value="A5">A5 Half Sheet (148 × 210 mm)</option>
                  </select>
                </div>
                <div>
                  <label className="form-label">Layout Style</label>
                  <select
                    className="form-select"
                    value={tradeConfig.paperInvoiceConfig.templateStyle}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, templateStyle: e.target.value as any } }))
                    }
                  >
                    <option value="CORPORATE_BLUE">Modern Corporate Header</option>
                    <option value="SOLAR_ENGINEERING">Solar &amp; Engineering Grid</option>
                    <option value="EXECUTIVE_MINIMAL">Executive Minimalist</option>
                    <option value="CLASSIC_LEDGER">Classic Double-Rule Trader</option>
                  </select>
                </div>
                <div>
                  <label className="form-label">Brand Accent</label>
                  <input
                    type="color"
                    className="form-input"
                    style={{ height: '38px', padding: '3px' }}
                    value={tradeConfig.paperInvoiceConfig.accentColorHex}
                    onChange={(e) =>
                      setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, accentColorHex: e.target.value } }))
                    }
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label className="form-label">Upload Business Logo (PNG/JPG)</label>
                  <input type="file" accept="image/*" className="form-input" style={{ fontSize: '11px' }} onChange={(e) => handleImageFileUpload('logoDataUrl', e.target.files?.[0])} />
                </div>
                <div>
                  <label className="form-label">Upload Official Stamp / Seal Image</label>
                  <input type="file" accept="image/*" className="form-input" style={{ fontSize: '11px' }} onChange={(e) => handleImageFileUpload('stampDataUrl', e.target.files?.[0])} />
                </div>
              </div>

              <input
                type="text"
                className="form-input"
                placeholder="Company Tagline (e.g. Authorized Tier-1 Solar & Electronics Dealers)"
                value={tradeConfig.paperInvoiceConfig.companyTagline}
                onChange={(e) =>
                  setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, companyTagline: e.target.value } }))
                }
              />

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Showroom Phone"
                  value={tradeConfig.storePhone}
                  onChange={(e) => setTradeConfig((p) => ({ ...p, storePhone: e.target.value }))}
                />
                <input
                  type="text"
                  className="form-input mono"
                  placeholder="NTN #"
                  value={tradeConfig.paperInvoiceConfig.ntnNumber}
                  onChange={(e) =>
                    setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, ntnNumber: e.target.value } }))
                  }
                />
                <input
                  type="text"
                  className="form-input mono"
                  placeholder="STRN #"
                  value={tradeConfig.paperInvoiceConfig.strnNumber}
                  onChange={(e) =>
                    setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, strnNumber: e.target.value } }))
                  }
                />
              </div>

              <input
                type="text"
                className="form-input"
                placeholder="Showroom / Warehouse Street Address"
                value={tradeConfig.storeAddress}
                onChange={(e) => setTradeConfig((p) => ({ ...p, storeAddress: e.target.value }))}
              />

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Bank Name (e.g. Meezan Bank)"
                  value={tradeConfig.paperInvoiceConfig.bankName}
                  onChange={(e) =>
                    setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, bankName: e.target.value } }))
                  }
                />
                <input
                  type="text"
                  className="form-input"
                  placeholder="Account Title"
                  value={tradeConfig.paperInvoiceConfig.bankTitle}
                  onChange={(e) =>
                    setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, bankTitle: e.target.value } }))
                  }
                />
                <input
                  type="text"
                  className="form-input mono"
                  placeholder="IBAN / Account #"
                  value={tradeConfig.paperInvoiceConfig.ibanNumber}
                  onChange={(e) =>
                    setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, ibanNumber: e.target.value } }))
                  }
                />
                <input
                  type="text"
                  className="form-input mono"
                  placeholder="Raast ID"
                  value={tradeConfig.paperInvoiceConfig.raastId}
                  onChange={(e) =>
                    setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, raastId: e.target.value } }))
                  }
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', fontSize: '11.5px' }}>
                {(
                  [
                    ['showSerialNumbers', 'Show Serial / IMEI Numbers'],
                    ['showWarrantyColumn', 'Show Warranty Column'],
                    ['showTechnicalSpecs', 'Show Technical Specs'],
                    ['showInstallmentSchedule', 'Print EMI Schedule Table'],
                    ['showGuarantorBlock', 'Print Guarantor CNIC & Signatures'],
                    ['showBankPaymentBox', 'Print Bank / Raast Payment Box'],
                    ['showAntiForgerySeal', 'Print Ed25519 QR Anti-Forgery Seal'],
                    ['showGuillocheWatermark', 'Vector Guilloche Security Pattern']
                  ] as Array<[keyof PaperInvoiceTemplateConfig, string]>
                ).map(([key, label]) => (
                  <label key={key} style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(tradeConfig.paperInvoiceConfig[key])}
                      onChange={(e) =>
                        setTradeConfig((p) => ({
                          ...p,
                          paperInvoiceConfig: { ...p.paperInvoiceConfig, [key]: e.target.checked }
                        }))
                      }
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              <div>
                <label className="form-label">Warranty &amp; Sale Terms Printed on Invoice</label>
                <textarea
                  rows={3}
                  className="form-input"
                  style={{ fontSize: '11.5px' }}
                  value={tradeConfig.paperInvoiceConfig.warrantyTermsText}
                  onChange={(e) =>
                    setTradeConfig((p) => ({ ...p, paperInvoiceConfig: { ...p.paperInvoiceConfig, warrantyTermsText: e.target.value } }))
                  }
                />
              </div>

              <button type="button" className="btn-primary" onClick={handleSaveTradeConfiguration} disabled={isSavingConfig} style={{ fontWeight: 800 }}>
                {isSavingConfig ? 'Saving Design...' : 'Save Paper Invoice Design for This Business'}
              </button>
            </div>
          </div>

          {/* Right Column: Live Interactive A4 / A5 Paper Preview */}
          <div style={{ backgroundColor: '#cbd5e1', borderRadius: '10px', padding: '12px', overflowY: 'auto' }}>
            <iframe
              title="Live Paper Invoice Studio Preview"
              srcDoc={samplePreviewHtml}
              style={{
                width: '100%',
                minHeight: '980px',
                border: 'none',
                borderRadius: '6px',
                backgroundColor: '#ffffff'
              }}
            />
          </div>
        </div>
      )}

      {/* Modal: Collect Installment Payment */}
      {collectingContract && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '440px' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>
                Collect Installment — {collectingContract.contractNumber}
              </h3>
              <button type="button" onClick={() => setCollectingContract(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCollectInstallmentSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '12.5px' }}>
                Customer: <strong>{collectingContract.customerName}</strong> • Remaining Balance:{' '}
                <strong className="mono" style={{ color: 'var(--accent-rose)' }}>{Money.formatPKR(collectingContract.remainingBalanceCents)}</strong>
              </div>
              <div>
                <label className="form-label">Amount Received (PKR) *</label>
                <input
                  type="number"
                  min="1"
                  step="any"
                  className="form-input mono"
                  style={{ fontSize: '16px', fontWeight: 800 }}
                  value={collectAmountRupees}
                  onChange={(e) => setCollectAmountRupees(Number(e.target.value) || 0)}
                  required
                  autoFocus
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label className="form-label">Payment Method</label>
                  <select className="form-select" value={collectMethod} onChange={(e) => setCollectMethod(e.target.value)}>
                    <option value="CASH">Cash</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="RAAST">Raast</option>
                    <option value="JAZZCASH_QR">JazzCash</option>
                    <option value="EASYPAISA_QR">EasyPaisa</option>
                  </select>
                </div>
                <div>
                  <label className="form-label">Reference #</label>
                  <input type="text" className="form-input mono" value={collectRef} onChange={(e) => setCollectRef(e.target.value)} />
                </div>
              </div>
              <input type="text" className="form-input" placeholder="Notes..." value={collectNotes} onChange={(e) => setCollectNotes(e.target.value)} />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="btn-secondary" onClick={() => setCollectingContract(null)}>Cancel</button>
                <button type="submit" className="btn-primary">Sign &amp; Issue Payment Receipt</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Log Defaulter Recovery Follow-Up */}
      {editingRecoveryContract && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '430px' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>
                Defaulter Follow-Up — {editingRecoveryContract.customerName}
              </h3>
              <button type="button" onClick={() => setEditingRecoveryContract(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label className="form-label">Customer Promised Payment Date</label>
                <input type="date" className="form-input mono" value={promisedDateInput} onChange={(e) => setPromisedDateInput(e.target.value)} />
              </div>
              <div>
                <label className="form-label">Recovery Officer Notes</label>
                <textarea rows={3} className="form-input" placeholder="Spoke with customer / guarantor..." value={recoveryNoteInput} onChange={(e) => setRecoveryNoteInput(e.target.value)} />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 700, color: 'var(--accent-rose)', cursor: 'pointer' }}>
                <input type="checkbox" checked={blacklistToggle} onChange={(e) => setBlacklistToggle(e.target.checked)} />
                <span>Blacklist Customer from Any Future Credit / Installments</span>
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="btn-secondary" onClick={() => setEditingRecoveryContract(null)}>Cancel</button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={async () => {
                    await POSBridge.trade.updateDefaulterMeta({
                      contractId: editingRecoveryContract.id,
                      isBlacklisted: blacklistToggle,
                      recoveryNotes: recoveryNoteInput,
                      promisedPaymentDate: promisedDateInput || null
                    });
                    setEditingRecoveryContract(null);
                    showToast('success', 'Saved recovery follow-up & defaulter status.');
                    await loadAllTradeData();
                  }}
                >
                  Save Follow-Up
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Signed A4 / A5 Paper Preview & Print Modal */}
      <PaperInvoicePreviewModal
        isOpen={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        storeName={tradeConfig.storeName}
        storePhone={tradeConfig.storePhone}
        storeAddress={tradeConfig.storeAddress}
        storeCity={tradeConfig.storeCity}
        config={tradeConfig.paperInvoiceConfig}
        doc={previewDoc}
      />

      {/* Multi-Copy / Multi-Device Tamper-Warning Warranty Seal Sticker Print Modal */}
      <WarrantyStickerPrintModal
        isOpen={sealStickerModalUnits.length > 0}
        onClose={() => setSealStickerModalUnits([])}
        storeName={tradeConfig.storeName}
        storePhone={tradeConfig.storePhone}
        units={sealStickerModalUnits}
      />
    </div>
  );
};

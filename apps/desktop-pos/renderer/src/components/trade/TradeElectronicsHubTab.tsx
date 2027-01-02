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
  // Sub-Tab 6: A4 Paper Designer & Anti-Forgery Verifier
  // --------------------------------------------------------------------------
  const [verifyQuery, setVerifyQuery] = useState('');
  const [verifyResult, setVerifyResult] = useState<any | null>(null);
  const [isSavingConfig, setIsSavingConfig] = useState(false);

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
    enabled: (activeSection === 'SEAL_VERIFIER' || activeSection === 'INVOICING') && !previewDoc && !collectingContract && !editingRecoveryContract,
    onScan: async (scannedCode) => {
      if (activeSection === 'SEAL_VERIFIER') {
        setVerifyQuery(scannedCode);
        const outcome = await POSBridge.trade.verifyInvoice(scannedCode, activeStoreId);
        setVerifyResult(outcome);
      } else if (activeSection === 'INVOICING') {
        await handleScanUnitIntoCart(scannedCode);
      }
    }
  });

  const handleAddProductToDraft = (prod: any) => {
    setDraftItems((prev) => {
      const idx = prev.findIndex((x) => x.productId === prod.id && !prod.serialTrackingEnabled);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + 1 };
        return copy;
      }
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
          serialNumbersInput: '',
          warrantyDays: prod.warrantyDays || 0,
          technicalNote: prod.technicalSpecs || prod.description || ''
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

        const { sale, installmentContract, signatureSeal } = finRes.data;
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
          signatureSeal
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

      const { sale, installmentContract, signatureSeal } = res.data;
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
        whatsappShareUrl: custPhone.trim() ? buildWhatsAppWebUrl(custPhone.trim(), waMsg) : undefined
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
                    <th style={{ width: '78px' }}>Qty</th>
                    <th style={{ width: '108px' }}>Rate (PKR)</th>
                    <th style={{ width: '92px' }}>Warranty (d)</th>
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
                            <input
                              type="number"
                              min="0"
                              className="form-input mono"
                              style={{ height: '30px', padding: '2px 6px' }}
                              title="Warranty in days (365 = 1 Year, 1825 = 5 Years)"
                              value={it.warrantyDays}
                              onChange={(e) =>
                                setDraftItems((prev) => prev.map((x) => (x.key === it.key ? { ...x, warrantyDays: Math.max(0, Number(e.target.value) || 0) } : x)))
                              }
                            />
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
          SECTION 8: DEDICATED INVOICE SEAL VERIFICATION PAGE (QR / 1D BARCODE GUN + FALLBACK)
          ======================================================================== */}
      {activeSection === 'SEAL_VERIFIER' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', flex: 1, overflowY: 'auto', maxWidth: '860px' }}>
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-accent)', borderRadius: '12px', padding: '20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <ShieldCheck size={22} color="var(--accent-emerald)" />
                <div>
                  <div style={{ fontSize: '15px', fontWeight: 800 }}>Scan Paper Invoice QR or 1D Seal Barcode</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    Point your USB/Bluetooth 1D or 2D scanner at the invoice seal — verification runs automatically. Typing the 16-character code or Invoice # works as a fallback.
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
                placeholder="Scan QR / 1D barcode, or type SIG-XXXX-XXXX-XXXX-XXXX / INV-..."
                value={verifyQuery}
                onChange={(e) => setVerifyQuery(e.target.value)}
                autoFocus
                required
              />
              <button type="submit" className="btn-primary" style={{ padding: '0 22px' }}>Verify Seal</button>
            </form>

            {verifyResult && (
              <div
                style={{
                  marginTop: '16px',
                  padding: '16px',
                  borderRadius: '10px',
                  backgroundColor: verifyResult.isAuthentic ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                  border: `1.5px solid ${verifyResult.isAuthentic ? 'var(--accent-emerald)' : 'var(--accent-rose)'}`
                }}
              >
                <div style={{ fontWeight: 900, fontSize: '14px', color: verifyResult.isAuthentic ? 'var(--accent-emerald)' : 'var(--accent-rose)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {verifyResult.isAuthentic ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
                  <span>
                    {verifyResult.isAuthentic
                      ? `AUTHENTIC ED25519 SIGNED DOCUMENT (${verifyResult.sealCode})`
                      : 'FORGED, TAMPERED, OR UNRECOGNIZED DOCUMENT'}
                  </span>
                </div>
                {verifyResult.isAuthentic && verifyResult.payload ? (
                  <div style={{ fontSize: '12.5px', marginTop: '10px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <div><strong>Invoice #:</strong> <span className="mono">{verifyResult.payload.inv}</span></div>
                    <div><strong>Customer:</strong> {verifyResult.payload.cn}</div>
                    <div><strong>True Total:</strong> <span className="mono">{Money.formatPKR(verifyResult.payload.tot)}</span></div>
                    <div><strong>True Paid / Due:</strong> <span className="mono">{Money.formatPKR(verifyResult.payload.pd)} / {Money.formatPKR(verifyResult.payload.due)}</span></div>
                    <div style={{ gridColumn: '1 / -1', fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                      <strong>Signed Items:</strong> {(verifyResult.payload.it || []).map((i: any) => `${i.n} ×${i.q}${i.sn ? ` [S/N:${i.sn}]` : ''}`).join(', ')}
                    </div>
                  </div>
                ) : (
                  <div style={{ fontSize: '12.5px', marginTop: '8px', color: 'var(--accent-rose)' }}>{verifyResult.reason}</div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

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
    </div>
  );
};

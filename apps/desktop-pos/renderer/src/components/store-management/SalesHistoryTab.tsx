import React, { useState, useEffect } from 'react';
import {
  Search,
  Receipt,
  RotateCcw,
  Eye,
  Printer,
  X,
  CheckCircle,
  AlertCircle,
  ShieldCheck
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { EntitlementService } from '../../services/entitlement.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import {
  DEFAULT_PAPER_INVOICE_CONFIG,
  PaymentMethod
} from '../../../../../../packages/shared-types/src/index.ts';
import { ReceiptModal } from '../ReceiptModal.tsx';
import {
  PaperInvoicePreviewModal,
  type PrintableCommercialDocData
} from '../trade/PaperInvoicePreviewModal.tsx';

interface SalesHistoryTabProps {
  user?: any;
  storeId?: string;
  licensePayload?: any;
  onReprintReceipt?: (sale: any) => void;
}

export const SalesHistoryTab: React.FC<SalesHistoryTabProps> = ({ user, storeId, licensePayload, onReprintReceipt }) => {
  const activeStoreId = storeId || user?.storeId;
  const [sales, setSales] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Selected Sale for Detailed Inspector
  const [selectedSale, setSelectedSale] = useState<any | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);

  // Embedded Receipt Reprint Modal (when used directly from AdminHubScreen)
  const [reprintSale, setReprintSale] = useState<any | null>(null);
  const [storeSettings, setStoreSettings] = useState<any>(null);
  const [tradeConfig, setTradeConfig] = useState<any>(null);
  const [paperPreviewDoc, setPaperPreviewDoc] = useState<PrintableCommercialDocData | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const isTradeLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'trade_electronics');

  // Refund Modal
  const [isRefundModalOpen, setIsRefundModalOpen] = useState(false);
  const [returnItems, setReturnItems] = useState<{ [saleItemId: string]: { qty: number; restock: boolean } }>({});
  const [refundReason, setRefundReason] = useState('Customer return / exchange');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>(PaymentMethod.CASH);

  const showBanner = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  const loadData = async () => {
    const [res, settings, tCfg] = await Promise.all([
      POSBridge.sales.search({
        storeId: activeStoreId,
        query: searchQuery,
        status: statusFilter
      }),
      POSBridge.settings.get(activeStoreId).catch(() => null),
      isTradeLicensed ? POSBridge.trade.getConfig(activeStoreId).catch(() => null) : Promise.resolve(null)
    ]);
    setSales(res || []);
    if (settings) setStoreSettings(settings);
    if (tCfg) setTradeConfig(tCfg);
  };

  useEffect(() => {
    loadData();
    window.addEventListener('billmate:sync-replicated', loadData);
    window.addEventListener('billmate:settings-updated', loadData);
    return () => {
      window.removeEventListener('billmate:sync-replicated', loadData);
      window.removeEventListener('billmate:settings-updated', loadData);
    };
  }, [searchQuery, statusFilter, activeStoreId]);

  const handleOpenDetails = async (sale: any) => {
    const details = await POSBridge.sales.getDetails(sale.id);
    setSelectedSale(details || sale);
    setIsDetailModalOpen(true);
  };

  const handleOpenPaperSignedInvoice = async (sale: any) => {
    try {
      const [details, sigRes, cfgRes, contracts] = await Promise.all([
        POSBridge.sales.getDetails(sale.id).catch(() => null),
        POSBridge.trade.getDocumentSignature('SALE', sale.id).catch(() => null),
        tradeConfig ? Promise.resolve(tradeConfig) : POSBridge.trade.getConfig(activeStoreId).catch(() => null),
        POSBridge.trade.listContracts({ storeId: activeStoreId }).catch(() => [])
      ]);
      if (cfgRes && !tradeConfig) setTradeConfig(cfgRes);
      const full = details || sale;
      const matchedContract = Array.isArray(contracts)
        ? contracts.find((c: any) => c.saleId === full.id || c.invoiceNumber === full.invoiceNumber)
        : null;
      const fullContract = matchedContract
        ? await POSBridge.trade.getContract(matchedContract.id).catch(() => matchedContract)
        : null;
      const seal = sigRes?.signature || sigRes || null;
      const paidCents = matchedContract
        ? (matchedContract.totalPaidCents ?? ((matchedContract.downPaymentCents || 0) + (matchedContract.paidInstallmentsCents || 0)))
        : (full.paidCents ?? full.paid_cents ?? full.totalCents ?? 0);
      const totalCents = matchedContract
        ? (matchedContract.totalContractCents ?? matchedContract.totalPayableCents ?? full.totalCents ?? 0)
        : (full.totalCents || 0);
      const balanceDueCents = matchedContract
        ? (matchedContract.remainingBalanceCents ?? Math.max(0, totalCents - paidCents))
        : Math.max(0, totalCents - paidCents);

      setPaperPreviewDoc({
        docTitle: fullContract ? 'INSTALLMENT SALE AGREEMENT & INVOICE' : 'COMMERCIAL INVOICE',
        docNumber: full.invoiceNumber || full.id,
        issuedAt: full.createdAt || new Date().toISOString(),
        customerName: full.customerName || fullContract?.customerName || 'Walk-in Customer',
        customerPhone: full.customerPhone || fullContract?.customerPhone || undefined,
        customerCnic: fullContract?.customerCnic || undefined,
        customerAddress: fullContract?.customerAddress || undefined,
        salesmanName: full.salesmanName || undefined,
        cashierName: full.cashierName || full.userName || undefined,
        items: (full.items || []).map((it: any) => {
          const unitPriceCents = it.unitPriceCents ?? it.unit_price_cents ?? 0;
          const discountCents = it.discountCents ?? it.discount_cents ?? 0;
          const qty = Number(it.quantity || 1);
          return {
            name: it.name || it.product_name || 'Item',
            sku: it.sku || undefined,
            unit: it.unit || 'PIECE',
            quantity: qty,
            unitPriceCents,
            discountCents,
            totalCents: it.netAmountCents ?? Math.max(0, Math.round(unitPriceCents * qty) - discountCents),
            serialNumber: it.serialNumber ?? it.serial_number ?? undefined,
            warrantyDays: it.warrantyDays ?? it.warranty_days ?? 0,
            technicalSpecs: it.notes || undefined
          };
        }),
        subtotalCents: full.subtotalCents ?? full.subtotal_cents ?? full.totalCents ?? 0,
        discountCents: full.discountCents ?? full.discount_cents ?? 0,
        taxCents: full.taxCents ?? full.tax_cents ?? 0,
        markupCents: fullContract?.markupAmountCents || 0,
        totalCents,
        paidCents,
        balanceDueCents,
        notes: full.notes || undefined,
        installmentContract: fullContract,
        signatureSeal: seal
      });
    } catch (err: any) {
      showBanner('error', `Could not open A4 Paper Invoice: ${err.message}`);
    }
  };

  const handleReprint = async (sale: any) => {
    if (isTradeLicensed) {
      await handleOpenPaperSignedInvoice(sale);
      return;
    }
    const details = await POSBridge.sales.getDetails(sale.id).catch(() => null);
    const full = details || sale;
    if (onReprintReceipt) {
      onReprintReceipt(full);
    } else {
      setReprintSale(full);
    }
  };

  const handleOpenRefund = (saleDetails: any) => {
    const initItems: any = {};
    for (const item of saleDetails.items || []) {
      initItems[item.id] = { qty: item.quantity, restock: true };
    }
    setReturnItems(initItems);
    setIsRefundModalOpen(true);
  };

  const handleExecuteRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSale) return;

    const payloadItems = (selectedSale.items || [])
      .filter((it: any) => (returnItems[it.id]?.qty || 0) > 0)
      .map((it: any) => ({
        saleItemId: it.id,
        productId: it.productId,
        variantId: it.variantId,
        batchId: it.batchId,
        quantity: returnItems[it.id].qty,
        restock: returnItems[it.id].restock
      }));

    if (payloadItems.length === 0) {
      showBanner('error', 'Please select at least 1 item to return.');
      return;
    }

    try {
      const res = await POSBridge.sales.refund({
        saleId: selectedSale.id,
        storeId: activeStoreId,
        userId: user?.id,
        items: payloadItems,
        refundMethod,
        reason: refundReason
      });

      if (res.success) {
        showBanner('success', `Refund processed successfully. Amount refunded: ${Money.formatPKR(res.data.totalRefundedCents)}`);
        setIsRefundModalOpen(false);
        setIsDetailModalOpen(false);
        loadData();
      } else {
        showBanner('error', `Refund failed: ${res.error}`);
      }
    } catch (err: any) {
      showBanner('error', `Refund failed: ${err.message}`);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {notice && (
        <div style={{
          marginBottom: '12px',
          padding: '10px 14px',
          borderRadius: '8px',
          backgroundColor: notice.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
          border: `1px solid ${notice.type === 'success' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)'}`,
          color: notice.type === 'success' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
          fontSize: '12px',
          fontWeight: 700,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {notice.type === 'success' ? <CheckCircle size={15} /> : <AlertCircle size={15} />}
            <span>{notice.text}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '2px', display: 'flex' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', gap: '12px' }}>
        <div style={{ display: 'flex', gap: '10px', flex: 1, maxWidth: '500px' }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search size={15} color="var(--text-muted)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              placeholder="Search invoice #, table # (e.g. Table 01), waiter, or customer..."
              className="form-input"
              style={{ paddingLeft: '36px' }}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <select
            className="form-select"
            style={{ width: '150px' }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="ALL">All Statuses</option>
            <option value="COMPLETED">Completed</option>
            <option value="REFUNDED">Refunded</option>
            <option value="PARTIALLY_REFUNDED">Partially Refunded</option>
          </select>
        </div>
      </div>

      {/* Sales List Table */}
      <div style={{ flex: 1, overflowY: 'auto', backgroundColor: 'var(--bg-card)', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
        <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>
              <th style={{ textAlign: 'left', padding: '12px 14px' }}>Invoice / Date</th>
              <th style={{ textAlign: 'left', padding: '12px 14px' }}>Customer / Table & Staff</th>
              <th style={{ textAlign: 'center', padding: '12px 14px' }}>Items</th>
              <th style={{ textAlign: 'right', padding: '12px 14px' }}>Gross Total</th>
              <th style={{ textAlign: 'right', padding: '12px 14px' }}>Net Paid</th>
              <th style={{ textAlign: 'center', padding: '12px 14px' }}>Status</th>
              <th style={{ textAlign: 'center', padding: '12px 14px' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {sales.map((s) => {
              const statusClass = s.status === 'COMPLETED' ? 'badge-completed' : s.status === 'REFUNDED' ? 'badge-refunded' : 'badge-pending';
              return (
                <tr key={s.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  <td style={{ padding: '12px 14px' }}>
                    <div className="mono" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                      {s.invoiceNumber || s.id}
                    </div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                      {new Date(s.createdAt).toLocaleString()}
                    </div>
                  </td>

                  <td style={{ padding: '12px 14px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        {s.customerName || 'Walk-in Customer'}
                      </span>
                      {s.tableNumber ? (
                        <span style={{
                          fontSize: '10px',
                          fontWeight: 800,
                          padding: '2px 7px',
                          borderRadius: '10px',
                          backgroundColor: 'rgba(16, 185, 129, 0.14)',
                          border: '1px solid rgba(16, 185, 129, 0.35)',
                          color: 'var(--accent-emerald)'
                        }}>
                          DINE-IN • {s.tableNumber}
                        </span>
                      ) : s.orderMode === 'TAKEAWAY' ? (
                        <span style={{
                          fontSize: '10px',
                          fontWeight: 800,
                          padding: '2px 7px',
                          borderRadius: '10px',
                          backgroundColor: 'rgba(99, 102, 241, 0.14)',
                          border: '1px solid rgba(99, 102, 241, 0.35)',
                          color: 'var(--accent-indigo)'
                        }}>
                          TAKEAWAY
                        </span>
                      ) : s.orderMode === 'DELIVERY' ? (
                        <span style={{
                          fontSize: '10px',
                          fontWeight: 800,
                          padding: '2px 7px',
                          borderRadius: '10px',
                          backgroundColor: 'rgba(245, 158, 11, 0.14)',
                          border: '1px solid rgba(245, 158, 11, 0.35)',
                          color: 'var(--accent-amber)'
                        }}>
                          DELIVERY
                        </span>
                      ) : null}
                    </div>
                    {(s.waiterName || s.salesmanName || s.cashierName || s.userName) && (
                      <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                        {s.waiterName ? `Waiter: ${s.waiterName} • ` : ''}
                        {s.salesmanName ? `Salesman: ${s.salesmanName} • ` : ''}
                        {(s.cashierName || s.userName) ? `Cashier: ${s.cashierName || s.userName}` : ''}
                      </div>
                    )}
                  </td>

                  <td style={{ textAlign: 'center', padding: '12px 14px' }} className="mono">
                    {s.itemsCount || s.items?.length || 1}
                  </td>

                  <td style={{ textAlign: 'right', padding: '12px 14px' }} className="mono">
                    {Money.formatPKR(s.totalCents)}
                  </td>

                  <td style={{ textAlign: 'right', padding: '12px 14px', fontWeight: 700 }} className="mono">
                    {Money.formatPKR(s.totalCents)}
                  </td>

                  <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                    <span className={`badge ${statusClass}`}>
                      {s.status}
                    </span>
                  </td>

                  <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '4px 10px', fontSize: '11px', marginRight: '6px' }}
                      onClick={() => handleOpenDetails(s)}
                    >
                      <Eye size={12} /> Details
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{
                        padding: '4px 10px',
                        fontSize: '11px',
                        ...(isTradeLicensed
                          ? { borderColor: 'rgba(16, 185, 129, 0.38)', color: 'var(--accent-emerald)' }
                          : {})
                      }}
                      onClick={() => handleReprint(s)}
                    >
                      {isTradeLicensed ? <ShieldCheck size={12} /> : <Printer size={12} />}{' '}
                      {isTradeLicensed ? 'A4 Signed Invoice' : 'Reprint'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Sale Details Modal */}
      {isDetailModalOpen && selectedSale && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '640px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <Receipt size={18} color="var(--accent-cyan)" />
                <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  Transaction Receipt — {selectedSale.invoiceNumber}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsDetailModalOpen(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            <div className="modal-body">
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '10px',
                padding: '12px 14px',
                backgroundColor: 'var(--bg-card)',
                borderRadius: '8px',
                border: '1px solid var(--border-subtle)',
                marginBottom: '16px'
              }}>
                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Customer / Service Type</div>
                  <div style={{ fontWeight: 700 }}>{selectedSale.customerName || 'Walk-in Guest'}</div>
                  {selectedSale.tableNumber ? (
                    <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-emerald)', marginTop: '2px' }}>
                      DINE-IN • {selectedSale.tableNumber}
                      {selectedSale.waiterName ? ` (Waiter: ${selectedSale.waiterName})` : ''}
                    </div>
                  ) : selectedSale.orderMode === 'TAKEAWAY' ? (
                    <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-indigo)', marginTop: '2px' }}>
                      TAKEAWAY {selectedSale.userName ? `(Cashier: ${selectedSale.userName})` : ''}
                    </div>
                  ) : selectedSale.orderMode === 'DELIVERY' ? (
                    <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-amber)', marginTop: '2px' }}>
                      DELIVERY
                    </div>
                  ) : null}
                </div>
                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Date &amp; Operators</div>
                  <div style={{ fontWeight: 700 }}>{new Date(selectedSale.createdAt).toLocaleString()}</div>
                  {selectedSale.salesmanName && (
                    <div style={{ fontSize: '11px', color: 'var(--accent-indigo)', fontWeight: 700, marginTop: '2px' }}>
                      Salesman: {selectedSale.salesmanName}
                    </div>
                  )}
                  {(selectedSale.cashierName || selectedSale.userName) && (
                    <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      Cashier: {selectedSale.cashierName || selectedSale.userName}
                    </div>
                  )}
                </div>
                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Status</div>
                  <div className="badge badge-completed">{selectedSale.status}</div>
                </div>
              </div>

              {/* Items Table */}
              <div style={{ maxHeight: '200px', overflowY: 'auto', border: '1px solid var(--border-subtle)', borderRadius: '8px', marginBottom: '16px' }}>
                <table style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                      <th style={{ textAlign: 'left', padding: '8px 10px' }}>Item</th>
                      <th style={{ textAlign: 'center', padding: '8px 10px' }}>Qty</th>
                      <th style={{ textAlign: 'right', padding: '8px 10px' }}>Price</th>
                      <th style={{ textAlign: 'right', padding: '8px 10px' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(selectedSale.items || []).map((it: any, idx: number) => {
                      const unitCents = it.unitPriceCents ?? it.unit_price_cents ?? 0;
                      const discCents = it.discountCents ?? it.discount_cents ?? 0;
                      const lineNet = it.netAmountCents ?? Math.max(0, Math.round(unitCents * (it.quantity || 1)) - discCents);
                      return (
                        <tr key={idx} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '8px 10px', fontWeight: 600 }}>{it.name || it.product_name}</td>
                          <td style={{ textAlign: 'center', padding: '8px 10px' }} className="mono">{it.quantity}</td>
                          <td style={{ textAlign: 'right', padding: '8px 10px' }} className="mono">{Money.formatPKR(unitCents)}</td>
                          <td style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 700 }} className="mono">{Money.formatPKR(lineNet)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Detailed Financial Summary */}
              <div style={{ padding: '12px 14px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--text-muted)' }}>
                  <span>Subtotal</span>
                  <span className="mono">{Money.formatPKR(selectedSale.subtotalCents ?? selectedSale.subtotal_cents ?? selectedSale.totalCents)}</span>
                </div>
                {(selectedSale.discountCents ?? selectedSale.discount_cents ?? 0) > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--accent-emerald)' }}>
                    <span>Discount</span>
                    <span className="mono">- {Money.formatPKR(selectedSale.discountCents ?? selectedSale.discount_cents ?? 0)}</span>
                  </div>
                )}
                {(selectedSale.taxCents ?? selectedSale.tax_cents ?? 0) > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--text-muted)' }}>
                    <span>Tax</span>
                    <span className="mono">{Money.formatPKR(selectedSale.taxCents ?? selectedSale.tax_cents ?? 0)}</span>
                  </div>
                )}
                {Array.isArray(selectedSale.appliedCharges) && selectedSale.appliedCharges.length > 0 ? (
                  selectedSale.appliedCharges.map((chg: any) => (
                    <div key={chg.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                      <span>{chg.name}</span>
                      <span className="mono">{Money.formatPKR(chg.amountCents || 0)}</span>
                    </div>
                  ))
                ) : (selectedSale.posChargesCents ?? selectedSale.pos_charges_cents ?? 0) > 0 ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                    <span>POS Charges</span>
                    <span className="mono">{Money.formatPKR(selectedSale.posChargesCents ?? selectedSale.pos_charges_cents ?? 0)}</span>
                  </div>
                ) : null}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' }}>
                  <span style={{ fontSize: '13px', fontWeight: 800 }}>Grand Total</span>
                  <span className="mono" style={{ fontSize: '19px', fontWeight: 800, color: 'var(--accent-cyan)' }}>
                    {Money.formatPKR(selectedSale.totalCents)}
                  </span>
                </div>
                {(selectedSale.paidCents ?? selectedSale.paid_cents ?? 0) > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--text-secondary)', paddingTop: '4px', borderTop: '1px dashed var(--border-subtle)' }}>
                    <span>Amount Paid / Received</span>
                    <span className="mono" style={{ fontWeight: 700 }}>{Money.formatPKR(selectedSale.paidCents ?? selectedSale.paid_cents ?? 0)}</span>
                  </div>
                )}
                {(selectedSale.changeCents ?? selectedSale.change_cents ?? 0) > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--accent-emerald)', fontWeight: 800 }}>
                    <span>Change Returned to Customer</span>
                    <span className="mono">{Money.formatPKR(selectedSale.changeCents ?? selectedSale.change_cents ?? 0)}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setIsDetailModalOpen(false);
                  handleReprint(selectedSale);
                }}
              >
                <Printer size={13} /> View / Print Receipt
              </button>
              {(!user || EntitlementService.hasPermission(user, 'pos:process_refund')) && selectedSale.status !== 'REFUNDED' && (
                <button
                  type="button"
                  className="btn-danger"
                  onClick={() => handleOpenRefund(selectedSale)}
                >
                  <RotateCcw size={13} /> Process Return / Refund
                </button>
              )}
              <button type="button" className="btn-secondary" onClick={() => setIsDetailModalOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Process Refund Modal (Zero Udhaar) */}
      {isRefundModalOpen && selectedSale && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '580px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <RotateCcw size={18} color="#ef4444" />
                <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  Refund Transaction — {selectedSale.invoiceNumber}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsRefundModalOpen(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleExecuteRefund} className="modal-body">
              <div style={{ maxHeight: '180px', overflowY: 'auto', border: '1px solid var(--border-subtle)', borderRadius: '8px', marginBottom: '14px' }}>
                <table style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                      <th style={{ textAlign: 'left', padding: '8px 10px' }}>Item</th>
                      <th style={{ textAlign: 'center', padding: '8px 10px' }}>Return Qty</th>
                      <th style={{ textAlign: 'center', padding: '8px 10px' }}>Restock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(selectedSale.items || []).map((it: any) => {
                      const state = returnItems[it.id] || { qty: 0, restock: true };
                      return (
                        <tr key={it.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '6px 10px', fontWeight: 600 }}>{it.name || it.product_name}</td>
                          <td style={{ textAlign: 'center', padding: '6px 10px' }}>
                            <input
                              type="number"
                              min="0"
                              max={it.quantity}
                              className="form-input mono"
                              style={{ width: '64px', height: '26px', margin: '0 auto', textAlign: 'center' }}
                              value={state.qty}
                              onChange={(e) =>
                                setReturnItems((prev) => ({
                                  ...prev,
                                  [it.id]: { ...state, qty: Math.min(it.quantity, Math.max(0, Number(e.target.value))) }
                                }))
                              }
                            />
                          </td>
                          <td style={{ textAlign: 'center', padding: '6px 10px' }}>
                            <input
                              type="checkbox"
                              checked={state.restock}
                              onChange={(e) =>
                                setReturnItems((prev) => ({
                                  ...prev,
                                  [it.id]: { ...state, restock: e.target.checked }
                                }))
                              }
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
                <div className="form-group">
                  <label className="form-label">Refund Tender Method</label>
                  <select
                    className="form-select"
                    value={refundMethod}
                    onChange={(e) => setRefundMethod(e.target.value as any)}
                  >
                    <option value={PaymentMethod.CASH}>Cash Drawer Refund</option>
                    <option value={PaymentMethod.STORE_CREDIT}>Store Credit / Voucher</option>
                    <option value={PaymentMethod.CARD_1LINK}>Card Refund (1Link)</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Reason for Return *</label>
                  <input
                    type="text"
                    required
                    className="form-input"
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                  />
                </div>
              </div>

              <div className="modal-footer" style={{ marginTop: '16px' }}>
                <button type="button" className="btn-secondary" onClick={() => setIsRefundModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-danger" style={{ padding: '8px 20px', fontWeight: 700 }}>
                  Confirm Refund
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {paperPreviewDoc && (
        <PaperInvoicePreviewModal
          isOpen={Boolean(paperPreviewDoc)}
          onClose={() => setPaperPreviewDoc(null)}
          storeName={storeSettings?.name || licensePayload?.business_name || 'Billmate Authorized Dealer'}
          storePhone={storeSettings?.phone}
          storeAddress={storeSettings?.address}
          storeCity={storeSettings?.city || licensePayload?.city}
          config={tradeConfig?.paperInvoiceConfig || DEFAULT_PAPER_INVOICE_CONFIG}
          doc={paperPreviewDoc}
        />
      )}

      {reprintSale && (
        <ReceiptModal
          sale={reprintSale}
          storeSettings={storeSettings}
          licensePayload={licensePayload}
          changeDueCents={reprintSale.changeCents ?? reprintSale.change_cents ?? 0}
          onClose={() => setReprintSale(null)}
          onNewSale={() => setReprintSale(null)}
        />
      )}
    </div>
  );
};

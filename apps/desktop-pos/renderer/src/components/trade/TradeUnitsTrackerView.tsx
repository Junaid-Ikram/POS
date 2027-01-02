import React, { useState, useEffect, useCallback } from 'react';
import {
  ScanBarcode,
  Search,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  ShieldCheck,
  Monitor,
  Warehouse,
  RotateCcw,
  Printer,
  RefreshCw,
  X,
  Wrench,
  Clock,
  User,
  Receipt
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { EntitlementService } from '../../services/entitlement.ts';
import { useBarcodeScannerGun } from '../../hooks/useBarcodeScannerGun.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import { WarrantyStickerPrintModal, type WarrantyStickerUnitItem } from './WarrantyStickerPrintModal.tsx';

interface TradeUnitsTrackerViewProps {
  user?: any;
  storeId?: string;
  licensePayload?: any;
}

const STATUS_META: Record<string, { label: string; bg: string; color: string; border: string }> = {
  ON_DISPLAY: {
    label: 'On Display (Ready to Sell)',
    bg: 'rgba(16, 185, 129, 0.14)',
    color: '#10b981',
    border: 'rgba(16, 185, 129, 0.35)'
  },
  IN_STOCK: {
    label: 'In Stock (Backroom)',
    bg: 'rgba(99, 102, 241, 0.12)',
    color: '#6366f1',
    border: 'rgba(99, 102, 241, 0.32)'
  },
  RESERVED: {
    label: 'Reserved (Draft Sale)',
    bg: 'rgba(245, 158, 11, 0.14)',
    color: '#f59e0b',
    border: 'rgba(245, 158, 11, 0.35)'
  },
  SOLD: {
    label: 'Sold',
    bg: 'rgba(239, 68, 68, 0.12)',
    color: '#ef4444',
    border: 'rgba(239, 68, 68, 0.35)'
  },
  RETURNED: {
    label: 'Returned',
    bg: 'rgba(148, 163, 184, 0.18)',
    color: 'var(--text-secondary)',
    border: 'var(--border-subtle)'
  },
  UNDER_REPAIR: {
    label: 'Under Repair',
    bg: 'rgba(234, 88, 12, 0.14)',
    color: '#ea580c',
    border: 'rgba(234, 88, 12, 0.35)'
  }
};

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const TradeUnitsTrackerView: React.FC<TradeUnitsTrackerViewProps> = ({
  user,
  storeId
}) => {
  const activeStoreId = storeId || user?.storeId;
  const roleUp = String(user?.role || '').toUpperCase();
  const isSalesmanOnly = roleUp === 'SALES_EXEC';
  const isAdmin = EntitlementService.isAdminRole(user);
  const canViewCostPrice = EntitlementService.canViewCostPrice(user);
  const canToggleDisplay = isAdmin || roleUp === 'MANAGER' || roleUp === 'STOREKEEPER';

  const [units, setUnits] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>(isSalesmanOnly ? 'ON_DISPLAY' : 'ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [scanInput, setScanInput] = useState('');
  const [inspectedUnit, setInspectedUnit] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([]);
  const [stickerModalUnits, setStickerModalUnits] = useState<WarrantyStickerUnitItem[]>([]);
  const [storeNameForStickers, setStoreNameForStickers] = useState('Authorized Computer & Electronics Store');
  const [storePhoneForStickers, setStorePhoneForStickers] = useState('');

  // Admin-only Refund & Return Modal
  const [refundTarget, setRefundTarget] = useState<any | null>(null);
  const [refundDisposition, setRefundDisposition] = useState<'ON_DISPLAY' | 'IN_STOCK' | 'UNDER_REPAIR' | 'RETURNED'>('IN_STOCK');
  const [refundReason, setRefundReason] = useState('');
  const [refundAmountRupees, setRefundAmountRupees] = useState<string>('');
  const [isProcessingRefund, setIsProcessingRefund] = useState(false);

  const showBanner = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 5000);
  };

  const loadUnits = useCallback(async () => {
    setIsLoading(true);
    try {
      const rows = await POSBridge.trade.listSerials({
        storeId: activeStoreId,
        status: isSalesmanOnly ? 'ON_DISPLAY' : statusFilter,
        onlyDisplay: isSalesmanOnly,
        hideCostPrice: !canViewCostPrice,
        query: searchQuery.trim() || undefined
      });
      setUnits(Array.isArray(rows) ? rows : []);
    } catch {
      setUnits([]);
    } finally {
      setIsLoading(false);
    }
  }, [activeStoreId, isSalesmanOnly, statusFilter, canViewCostPrice, searchQuery]);

  useEffect(() => {
    loadUnits();
    POSBridge.trade.getConfig(activeStoreId).then((cfg) => {
      if (cfg?.storeName) setStoreNameForStickers(cfg.storeName);
      if (cfg?.storePhone) setStorePhoneForStickers(cfg.storePhone);
    }).catch(() => {});
  }, [loadUnits, activeStoreId]);

  const handleScanLookup = useCallback(
    async (rawCode: string) => {
      const code = String(rawCode || '').trim();
      if (!code) return;
      setScanInput(code);
      try {
        const res = await POSBridge.trade.lookupUnit(code, activeStoreId, {
          hideCostPrice: !canViewCostPrice
        });
        if (!res) {
          setInspectedUnit(null);
          showBanner('error', `No unit found matching barcode, unit code, or serial "${code}".`);
          return;
        }
        setInspectedUnit(res);
      } catch (err: any) {
        showBanner('error', err?.message || 'Barcode lookup failed.');
      }
    },
    [activeStoreId, canViewCostPrice]
  );

  // Global handheld scanner gun listener (works without clicking the input)
  useBarcodeScannerGun({
    enabled: !refundTarget && stickerModalUnits.length === 0,
    onScan: (code) => {
      handleScanLookup(code);
    }
  });

  const handleToggleUnitStatus = async (unit: any, nextStatus: 'ON_DISPLAY' | 'IN_STOCK' | 'UNDER_REPAIR') => {
    if (!canToggleDisplay) return;
    const res = await POSBridge.trade.updateUnitStatus({
      storeId: activeStoreId,
      unitId: unit.id,
      status: nextStatus,
      actorUserId: user?.id,
      actorName: user?.fullName || user?.username
    });
    if (res?.success) {
      showBanner('success', `Unit ${unit.unitCode || unit.serialNumber} moved to ${STATUS_META[nextStatus]?.label || nextStatus}.`);
      await loadUnits();
      if (inspectedUnit?.id === unit.id) {
        await handleScanLookup(unit.unitBarcode || unit.serialNumber);
      }
    } else {
      showBanner('error', res?.error || 'Could not update unit status.');
    }
  };

  const handleConfirmAdminRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget || !isAdmin) return;
    setIsProcessingRefund(true);
    try {
      const res = await POSBridge.trade.refundUnit({
        storeId: activeStoreId,
        unitId: refundTarget.id,
        disposition: refundDisposition,
        reason: refundReason.trim() || 'Customer return',
        refundAmountCents: refundAmountRupees ? Money.toCents(Number(refundAmountRupees) || 0) : undefined,
        callerUserId: user?.id,
        callerRole: user?.role
      });
      if (res?.success) {
        showBanner(
          'success',
          `Return & refund processed by Admin. Unit placed in ${STATUS_META[refundDisposition]?.label || refundDisposition}.`
        );
        const codeToRefresh = refundTarget.unitBarcode || refundTarget.serialNumber;
        setRefundTarget(null);
        setRefundReason('');
        setRefundAmountRupees('');
        await loadUnits();
        if (codeToRefresh) await handleScanLookup(codeToRefresh);
      } else {
        showBanner('error', res?.error || 'Refund failed.');
      }
    } finally {
      setIsProcessingRefund(false);
    }
  };

  const toStickerUnit = (u: any): WarrantyStickerUnitItem => ({
    unitId: u.id,
    productName: u.productName || 'Hardware Unit',
    unitCode: u.unitCode || null,
    unitBarcode: u.unitBarcode || null,
    serialNumber: u.serialNumber || null,
    invoiceNumber: u.saleInvoiceNumber || null,
    warrantyDays: Number(u.warrantyDays || 0),
    warrantyExpiresAt: u.warrantyExpiresAt || null,
    soldAt: u.soldAt || null
  });

  const handlePrintUnitSticker = (unit: any) => {
    setStickerModalUnits([toStickerUnit(unit)]);
  };

  const handleBatchPrintSelectedStickers = () => {
    const chosen =
      selectedUnitIds.length > 0
        ? units.filter((u) => selectedUnitIds.includes(u.id))
        : units;
    if (chosen.length === 0) return;
    setStickerModalUnits(chosen.map(toStickerUnit));
  };

  const onDisplayCount = units.filter((u) => u.status === 'ON_DISPLAY').length;
  const inStockCount = units.filter((u) => u.status === 'IN_STOCK').length;
  const reservedCount = units.filter((u) => u.status === 'RESERVED').length;
  const soldCount = units.filter((u) => u.status === 'SOLD').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '4px 0' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ScanBarcode size={20} color="var(--accent-indigo)" />
            <span>Unit &amp; Barcode Tracker</span>
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
            {isSalesmanOnly
              ? 'Showing On-Display units ready for sale. Scan any barcode to check status, sale history & warranty.'
              : 'Manage On-Display vs In-Stock backroom units, scan barcodes for full lifecycle & warranty, and process Admin-only returns.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {units.length > 0 && (
            <button
              type="button"
              className="btn-primary"
              onClick={handleBatchPrintSelectedStickers}
            >
              <Printer size={14} />{' '}
              {selectedUnitIds.length > 0
                ? `Print Selected Warranty Stickers (${selectedUnitIds.length})`
                : `Bulk Print Warranty Stickers (${units.length})`}
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={loadUnits} disabled={isLoading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {notice && (
        <div style={{
          padding: '10px 14px',
          borderRadius: '8px',
          backgroundColor: notice.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
          border: `1px solid ${notice.type === 'success' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)'}`,
          color: notice.type === 'success' ? '#10b981' : '#ef4444',
          fontSize: '12.5px',
          fontWeight: 700,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {notice.type === 'success' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
            <span>{notice.text}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* Live Barcode Scanner Inspector Bar */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-accent)',
        borderRadius: '12px',
        padding: '16px 18px',
        boxShadow: 'var(--shadow-card)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ScanBarcode size={16} color="var(--accent-indigo)" />
            <span style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-primary)' }}>
              Scan Unit Barcode, Unique Code, or Manufacturer S/N
            </span>
          </div>
          <span style={{ fontSize: '11px', color: 'var(--accent-emerald)', fontWeight: 700 }}>
            USB / Bluetooth Scanner Ready — Scan anywhere on this page
          </span>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleScanLookup(scanInput);
          }}
          style={{ display: 'flex', gap: '10px' }}
        >
          <input
            type="text"
            className="form-input mono"
            placeholder="Scan barcode (e.g. 27...) or type UNT-XXXX / Manufacturer Serial..."
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            style={{ flex: 1, fontSize: '13px' }}
          />
          <button type="submit" className="btn-primary" style={{ padding: '0 20px' }}>
            <Search size={14} /> Inspect Unit
          </button>
        </form>

        {/* Inspected Unit Lifecycle Card */}
        {inspectedUnit && (
          <div style={{
            marginTop: '16px',
            padding: '16px',
            borderRadius: '10px',
            backgroundColor: 'var(--bg-surface-elevated)',
            border: inspectedUnit.alreadySold ? '2px solid rgba(239, 68, 68, 0.5)' : '1px solid var(--border-subtle)'
          }}>
            {inspectedUnit.alreadySold && (
              <div style={{
                marginBottom: '14px',
                padding: '10px 14px',
                borderRadius: '8px',
                backgroundColor: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(239, 68, 68, 0.4)',
                color: '#ef4444',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '10px'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, fontSize: '13px' }}>
                  <ShieldAlert size={18} />
                  <span>ALREADY SOLD — DOUBLE-SELL BLOCKED (Cannot be added to another invoice)</span>
                </div>
                {isAdmin ? (
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ backgroundColor: '#dc2626', fontSize: '12px', padding: '6px 14px' }}
                    onClick={() => {
                      setRefundTarget(inspectedUnit);
                      setRefundDisposition('IN_STOCK');
                      setRefundAmountRupees(String(Money.toRupees(inspectedUnit.sellingPriceCents || 0)));
                    }}
                  >
                    <RotateCcw size={13} /> Process Return &amp; Refund (Admin)
                  </button>
                ) : (
                  <span style={{ fontSize: '11px', fontWeight: 700 }}>
                    Only Admin can process returns/refunds
                  </span>
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)' }}>
                  {inspectedUnit.productName}
                </div>
                <div className="mono" style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '3px' }}>
                  Code: <strong>{inspectedUnit.unitCode || '—'}</strong> • Barcode: <strong>{inspectedUnit.unitBarcode || '—'}</strong> • Mfr S/N: <strong>{inspectedUnit.serialNumber}</strong>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{
                  padding: '5px 12px',
                  borderRadius: '999px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  backgroundColor: STATUS_META[inspectedUnit.status]?.bg || 'var(--bg-inset)',
                  color: STATUS_META[inspectedUnit.status]?.color || 'var(--text-primary)',
                  border: `1px solid ${STATUS_META[inspectedUnit.status]?.border || 'var(--border-subtle)'}`
                }}>
                  {STATUS_META[inspectedUnit.status]?.label || inspectedUnit.status}
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '5px 10px', fontSize: '11.5px' }}
                  onClick={() => handlePrintUnitSticker(inspectedUnit)}
                >
                  <Printer size={13} /> Print Sticker
                </button>
                <button
                  type="button"
                  onClick={() => setInspectedUnit(null)}
                  style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Lifecycle Details Grid */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
              gap: '10px',
              marginTop: '14px'
            }}>
              <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Imported / Stocked On</div>
                <div style={{ fontSize: '12.5px', fontWeight: 700, marginTop: '3px' }}>
                  {inspectedUnit.importedAt ? new Date(inspectedUnit.importedAt).toLocaleString('en-PK') : '—'}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  {inspectedUnit.supplierName ? `Supplier: ${inspectedUnit.supplierName}` : 'Direct Stock-In'}
                  {inspectedUnit.purchaseRef ? ` (${inspectedUnit.purchaseRef})` : ''}
                </div>
              </div>

              <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Pricing</div>
                <div className="mono" style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--price-text)', marginTop: '3px' }}>
                  Sale: {Money.formatPKR(inspectedUnit.sellingPriceCents || 0)}
                </div>
                {canViewCostPrice && (
                  <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Cost: {Money.formatPKR(inspectedUnit.unitCostCents || 0)}
                  </div>
                )}
              </div>

              <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Sale &amp; Staff Attribution</div>
                {inspectedUnit.soldAt ? (
                  <>
                    <div style={{ fontSize: '12px', fontWeight: 700, marginTop: '3px' }}>
                      Sold: {new Date(inspectedUnit.soldAt).toLocaleDateString('en-PK')}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      {inspectedUnit.saleInvoiceNumber ? `Inv: ${inspectedUnit.saleInvoiceNumber}` : ''}
                      {inspectedUnit.customerName ? ` • ${inspectedUnit.customerName}` : ''}
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--accent-indigo)', fontWeight: 700, marginTop: '2px' }}>
                      {inspectedUnit.soldBySalesmanName ? `Salesman: ${inspectedUnit.soldBySalesmanName}` : ''}
                      {inspectedUnit.soldBySalesmanName && inspectedUnit.soldByCashierName ? ' • ' : ''}
                      {inspectedUnit.soldByCashierName ? `Cashier: ${inspectedUnit.soldByCashierName}` : ''}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>Not sold yet</div>
                )}
              </div>

              <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Warranty Status</div>
                <div style={{
                  fontSize: '12.5px',
                  fontWeight: 800,
                  marginTop: '3px',
                  color: inspectedUnit.warrantyStatus === 'ACTIVE' ? '#10b981' : inspectedUnit.warrantyStatus === 'EXPIRED' ? '#ef4444' : 'var(--text-secondary)'
                }}>
                  {inspectedUnit.warrantyStatus === 'ACTIVE'
                    ? `ACTIVE (${inspectedUnit.warrantyRemainingDays} days left)`
                    : inspectedUnit.warrantyStatus === 'EXPIRED'
                      ? 'EXPIRED'
                      : inspectedUnit.warrantyDays > 0
                        ? `${inspectedUnit.warrantyDays} days (starts on sale)`
                        : 'No Warranty'}
                </div>
                {inspectedUnit.warrantyExpiresAt && (
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Ends: {new Date(inspectedUnit.warrantyExpiresAt).toLocaleDateString('en-PK')}
                  </div>
                )}
              </div>
            </div>

            {/* Quick Placement Controls for Admin / Manager / Storekeeper */}
            {canToggleDisplay && inspectedUnit.status !== 'SOLD' && inspectedUnit.status !== 'RESERVED' && (
              <div style={{ marginTop: '12px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {inspectedUnit.status !== 'ON_DISPLAY' && (
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ fontSize: '12px', padding: '6px 14px' }}
                    onClick={() => handleToggleUnitStatus(inspectedUnit, 'ON_DISPLAY')}
                  >
                    <Monitor size={13} /> Mark On Display (Show to Salesmen)
                  </button>
                )}
                {inspectedUnit.status !== 'IN_STOCK' && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: '12px', padding: '6px 14px' }}
                    onClick={() => handleToggleUnitStatus(inspectedUnit, 'IN_STOCK')}
                  >
                    <Warehouse size={13} /> Move to Backroom Stock
                  </button>
                )}
                {inspectedUnit.status !== 'UNDER_REPAIR' && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: '12px', padding: '6px 14px' }}
                    onClick={() => handleToggleUnitStatus(inspectedUnit, 'UNDER_REPAIR')}
                  >
                    <Wrench size={13} /> Mark Under Repair
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Summary KPI Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px' }}>
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px 16px' }}>
          <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>On Display (Ready)</div>
          <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: '#10b981', marginTop: '4px' }}>{onDisplayCount}</div>
        </div>
        {!isSalesmanOnly && (
          <>
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px 16px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>In Stock (Backroom)</div>
              <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: '#6366f1', marginTop: '4px' }}>{inStockCount}</div>
            </div>
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px 16px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Reserved (Drafts)</div>
              <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: '#f59e0b', marginTop: '4px' }}>{reservedCount}</div>
            </div>
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px 16px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Sold Units</div>
              <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: '#ef4444', marginTop: '4px' }}>{soldCount}</div>
            </div>
          </>
        )}
      </div>

      {/* Filter Bar + Unit Table */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '12px',
        padding: '16px 18px',
        boxShadow: 'var(--shadow-card)'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
          <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: '420px' }}>
            <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              className="form-input"
              style={{ paddingLeft: '34px' }}
              placeholder="Search product, unique code, barcode, serial, customer..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          {!isSalesmanOnly && (
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {[
                { id: 'ALL', label: 'All Units' },
                { id: 'ON_DISPLAY', label: 'On Display' },
                { id: 'IN_STOCK', label: 'In Stock' },
                { id: 'RESERVED', label: 'Reserved' },
                { id: 'SOLD', label: 'Sold' },
                { id: 'RETURNED', label: 'Returned' },
                { id: 'UNDER_REPAIR', label: 'Under Repair' }
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '8px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: statusFilter === st.id ? '1px solid var(--accent-indigo)' : '1px solid var(--border-subtle)',
                    backgroundColor: statusFilter === st.id ? 'var(--accent-soft)' : 'var(--bg-surface-elevated)',
                    color: statusFilter === st.id ? 'var(--accent-indigo)' : 'var(--text-secondary)'
                  }}
                >
                  {st.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="table-container" style={{ boxShadow: 'none' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: '36px', textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    checked={units.length > 0 && selectedUnitIds.length === units.length}
                    onChange={(e) =>
                      setSelectedUnitIds(e.target.checked ? units.map((u) => u.id) : [])
                    }
                  />
                </th>
                <th>Unit Code / Barcode</th>
                <th>Product &amp; Mfr S/N</th>
                <th>Status</th>
                <th>Imported</th>
                <th>Sold / Staff</th>
                <th style={{ textAlign: 'right' }}>Price</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {units.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)' }}>
                    {isSalesmanOnly
                      ? 'No On-Display units available right now. Ask Admin/Storekeeper to mark stocked items as On Display.'
                      : 'No serialized units found. Add stock via Stock In (GRN) to generate unique unit codes and barcodes.'}
                  </td>
                </tr>
              ) : (
                units.map((u) => {
                  const st = STATUS_META[u.status] || STATUS_META.IN_STOCK;
                  const isChecked = selectedUnitIds.includes(u.id);
                  return (
                    <tr key={u.id}>
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) =>
                            setSelectedUnitIds((prev) =>
                              e.target.checked ? [...prev, u.id] : prev.filter((id) => id !== u.id)
                            )
                          }
                        />
                      </td>
                      <td className="mono" style={{ fontSize: '11.5px' }}>
                        <div style={{ fontWeight: 800, color: 'var(--text-primary)' }}>{u.unitCode || '—'}</div>
                        <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>{u.unitBarcode || '—'}</div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{u.productName}</div>
                        <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          S/N: {u.serialNumber}
                        </div>
                      </td>
                      <td>
                        <span style={{
                          padding: '3px 9px',
                          borderRadius: '999px',
                          fontSize: '10.5px',
                          fontWeight: 800,
                          backgroundColor: st.bg,
                          color: st.color,
                          border: `1px solid ${st.border}`,
                          whiteSpace: 'nowrap'
                        }}>
                          {st.label}
                        </span>
                      </td>
                      <td style={{ fontSize: '11.5px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                        {u.importedAt ? new Date(u.importedAt).toLocaleDateString('en-PK') : '—'}
                      </td>
                      <td style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                        {u.soldAt ? (
                          <div>
                            <div style={{ fontWeight: 700 }}>{u.customerName || 'Sold'} ({new Date(u.soldAt).toLocaleDateString('en-PK')})</div>
                            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                              {u.soldBySalesmanName ? `S: ${u.soldBySalesmanName}` : ''}
                              {u.soldBySalesmanName && u.soldByCashierName ? ' • ' : ''}
                              {u.soldByCashierName ? `C: ${u.soldByCashierName}` : ''}
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="mono" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 700, color: 'var(--price-text)' }}>{Money.formatPKR(u.sellingPriceCents || 0)}</div>
                        {canViewCostPrice && (
                          <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                            Cost: {Money.formatPKR(u.unitCostCents || 0)}
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '6px' }}>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '4px 9px', fontSize: '11px' }}
                            onClick={() => handleScanLookup(u.unitBarcode || u.serialNumber)}
                            title="Inspect full lifecycle & warranty"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '4px 8px', fontSize: '11px' }}
                            onClick={() => handlePrintUnitSticker(u)}
                            title="Print unit barcode sticker"
                          >
                            <Printer size={12} />
                          </button>
                          {canToggleDisplay && u.status === 'IN_STOCK' && (
                            <button
                              type="button"
                              className="btn-primary"
                              style={{ padding: '4px 9px', fontSize: '11px' }}
                              onClick={() => handleToggleUnitStatus(u, 'ON_DISPLAY')}
                            >
                              Put on Display
                            </button>
                          )}
                          {canToggleDisplay && u.status === 'ON_DISPLAY' && (
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: '4px 9px', fontSize: '11px' }}
                              onClick={() => handleToggleUnitStatus(u, 'IN_STOCK')}
                            >
                              Move to Stock
                            </button>
                          )}
                          {isAdmin && u.status === 'SOLD' && (
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: '4px 9px', fontSize: '11px', color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.35)' }}
                              onClick={() => {
                                setRefundTarget(u);
                                setRefundDisposition('IN_STOCK');
                                setRefundAmountRupees(String(Money.toRupees(u.sellingPriceCents || 0)));
                              }}
                            >
                              <RotateCcw size={11} /> Refund
                            </button>
                          )}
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

      {/* Admin-Only Return & Refund Modal */}
      {refundTarget && isAdmin && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '500px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <RotateCcw size={18} color="#ef4444" />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>Admin Return &amp; Refund</h3>
              </div>
              <button type="button" onClick={() => setRefundTarget(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleConfirmAdminRefund} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontWeight: 800, fontSize: '13.5px' }}>{refundTarget.productName}</div>
                <div className="mono" style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  Code: {refundTarget.unitCode || '—'} • S/N: {refundTarget.serialNumber}
                </div>
                {refundTarget.customerName && (
                  <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                    Customer: {refundTarget.customerName} {refundTarget.saleInvoiceNumber ? `• Invoice: ${refundTarget.saleInvoiceNumber}` : ''}
                  </div>
                )}
              </div>

              <div className="form-group">
                <label className="form-label">Where should this returned unit be placed? *</label>
                <select
                  className="form-select"
                  value={refundDisposition}
                  onChange={(e) => setRefundDisposition(e.target.value as any)}
                >
                  <option value="IN_STOCK">In Stock (Backroom — prepare / check later before putting on display)</option>
                  <option value="ON_DISPLAY">On Display (Immediately ready for salesmen to sell)</option>
                  <option value="UNDER_REPAIR">Under Repair (Needs servicing / RMA before resale)</option>
                  <option value="RETURNED">Returned / Quarantine (Do not restock for sale)</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Refund Amount (PKR)</label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  className="form-input mono"
                  value={refundAmountRupees}
                  onChange={(e) => setRefundAmountRupees(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Return / Refund Reason *</label>
                <input
                  type="text"
                  required
                  className="form-input"
                  placeholder="e.g. Customer changed mind, hardware fault under warranty..."
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                />
              </div>

              <div className="modal-footer" style={{ padding: 0 }}>
                <button type="button" className="btn-secondary" onClick={() => setRefundTarget(null)}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={isProcessingRefund} style={{ backgroundColor: '#dc2626' }}>
                  {isProcessingRefund ? 'Processing...' : 'Confirm Return & Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <WarrantyStickerPrintModal
        isOpen={stickerModalUnits.length > 0}
        onClose={() => setStickerModalUnits([])}
        storeName={storeNameForStickers}
        storePhone={storePhoneForStickers}
        units={stickerModalUnits}
      />
    </div>
  );
};

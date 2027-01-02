import React, { useState, useEffect, useCallback } from 'react';
import {
  Wrench,
  Plus,
  ScanBarcode,
  Search,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Truck,
  PackageCheck,
  UserCheck,
  RefreshCw,
  X
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { EntitlementService } from '../../services/entitlement.ts';
import { useBarcodeScannerGun } from '../../hooks/useBarcodeScannerGun.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import { renderBarcodeSvgMarkup } from '../../../../../../packages/domain/src/barcode-svg.ts';

interface TradeRepairsViewProps {
  user?: any;
  storeId?: string;
  licensePayload?: any;
}

const REPAIR_STATUS_META: Record<string, { label: string; bg: string; color: string; border: string }> = {
  RECEIVED_FROM_CUSTOMER: {
    label: 'Received at Shop',
    bg: 'rgba(99, 102, 241, 0.12)',
    color: '#6366f1',
    border: 'rgba(99, 102, 241, 0.32)'
  },
  SENT_TO_THIRD_PARTY: {
    label: 'Sent to 3rd Party',
    bg: 'rgba(245, 158, 11, 0.14)',
    color: '#f59e0b',
    border: 'rgba(245, 158, 11, 0.35)'
  },
  REPAIRED_READY: {
    label: 'Repaired & Ready',
    bg: 'rgba(6, 182, 212, 0.14)',
    color: '#06b6d4',
    border: 'rgba(6, 182, 212, 0.35)'
  },
  DELIVERED_TO_CUSTOMER: {
    label: 'Customer Received',
    bg: 'rgba(16, 185, 129, 0.14)',
    color: '#10b981',
    border: 'rgba(16, 185, 129, 0.35)'
  },
  UNREPAIRABLE: {
    label: 'Unrepairable',
    bg: 'rgba(239, 68, 68, 0.12)',
    color: '#ef4444',
    border: 'rgba(239, 68, 68, 0.35)'
  },
  CANCELLED: {
    label: 'Cancelled',
    bg: 'rgba(148, 163, 184, 0.18)',
    color: 'var(--text-secondary)',
    border: 'var(--border-subtle)'
  }
};

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const TradeRepairsView: React.FC<TradeRepairsViewProps> = ({
  user,
  storeId
}) => {
  const activeStoreId = storeId || user?.storeId;
  const canViewCostPrice = EntitlementService.canViewCostPrice(user);

  const [tickets, setTickets] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [scanInput, setScanInput] = useState('');
  const [inspectedTicket, setInspectedTicket] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create Ticket Modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [deviceSerial, setDeviceSerial] = useState('');
  const [issueDescription, setIssueDescription] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [thirdPartyVendor, setThirdPartyVendor] = useState('');
  const [thirdPartyPhone, setThirdPartyPhone] = useState('');
  const [thirdPartyCostRupees, setThirdPartyCostRupees] = useState<string>('0');
  const [customerChargeRupees, setCustomerChargeRupees] = useState<string>('0');
  const [advancePaidRupees, setAdvancePaidRupees] = useState<string>('0');
  const [sentImmediately, setSentImmediately] = useState(true);
  const [expectedReturnDate, setExpectedReturnDate] = useState('');
  const [notes, setNotes] = useState('');

  // Update Cost / Delivery Modal
  const [editingTicket, setEditingTicket] = useState<any | null>(null);
  const [editVendor, setEditVendor] = useState('');
  const [editThirdPartyCost, setEditThirdPartyCost] = useState('0');
  const [editCustomerCharge, setEditCustomerCharge] = useState('0');
  const [editTotalPaid, setEditTotalPaid] = useState('0');
  const [editStatus, setEditStatus] = useState('SENT_TO_THIRD_PARTY');
  const [editCustomerReceived, setEditCustomerReceived] = useState(false);
  const [editNotes, setEditNotes] = useState('');

  const showBanner = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 5000);
  };

  const loadTickets = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await POSBridge.trade.listRepairTickets({
        storeId: activeStoreId,
        status: statusFilter,
        search: searchQuery.trim() || undefined,
        hideCostPrice: !canViewCostPrice
      });
      const rows = Array.isArray(res) ? res : (res?.tickets || []);
      setTickets(rows);
    } catch {
      setTickets([]);
    } finally {
      setIsLoading(false);
    }
  }, [activeStoreId, statusFilter, searchQuery, canViewCostPrice]);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  const handleScanLookup = useCallback(
    async (rawCode: string) => {
      const code = String(rawCode || '').trim();
      if (!code) return;
      setScanInput(code);
      try {
        const res = await POSBridge.trade.lookupRepair(code, activeStoreId, {
          hideCostPrice: !canViewCostPrice
        });
        if (!res) {
          setInspectedTicket(null);
          showBanner('error', `No repair ticket found for barcode / ticket # "${code}".`);
          return;
        }
        setInspectedTicket(res);
      } catch (err: any) {
        showBanner('error', err?.message || 'Repair barcode lookup failed.');
      }
    },
    [activeStoreId, canViewCostPrice]
  );

  useBarcodeScannerGun({
    enabled: !isCreateOpen && !editingTicket,
    onScan: (code) => {
      handleScanLookup(code);
    }
  });

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await POSBridge.trade.createRepairTicket({
      storeId: activeStoreId,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim() || '',
      deviceName: deviceName.trim(),
      manufacturerSerial: deviceSerial.trim() || undefined,
      issueDescription: issueDescription.trim(),
      quantity: Math.max(1, Number(quantity) || 1),
      thirdPartyVendor: thirdPartyVendor.trim() || undefined,
      thirdPartyPhone: thirdPartyPhone.trim() || undefined,
      thirdPartyCostCents: canViewCostPrice ? Money.toCents(Number(thirdPartyCostRupees) || 0) : 0,
      customerChargeCents: Money.toCents(Number(customerChargeRupees) || 0),
      advancePaidCents: Money.toCents(Number(advancePaidRupees) || 0),
      sentToThirdPartyNow: sentImmediately,
      userId: user?.id,
      userName: user?.fullName || user?.username,
      notes: notes.trim() || undefined
    });

    if (res?.success && res.data) {
      showBanner('success', `Repair Ticket ${res.data.ticketNumber} created with Barcode ${res.data.repairBarcode}.`);
      setIsCreateOpen(false);
      setCustomerName('');
      setCustomerPhone('');
      setDeviceName('');
      setDeviceSerial('');
      setIssueDescription('');
      setQuantity(1);
      setThirdPartyVendor('');
      setThirdPartyPhone('');
      setThirdPartyCostRupees('0');
      setCustomerChargeRupees('0');
      setAdvancePaidRupees('0');
      setExpectedReturnDate('');
      setNotes('');
      setInspectedTicket(res.data);
      await loadTickets();
    } else {
      showBanner('error', res?.error || 'Could not create repair ticket.');
    }
  };

  const openEditModal = (t: any) => {
    setEditingTicket(t);
    setEditVendor(t.thirdPartyVendor || '');
    setEditThirdPartyCost(String(Money.toRupees(t.thirdPartyCostCents || 0)));
    setEditCustomerCharge(String(Money.toRupees(t.customerChargeCents || 0)));
    setEditTotalPaid(String(Money.toRupees(t.customerPaidCents || 0)));
    setEditStatus(t.status || 'SENT_TO_THIRD_PARTY');
    setEditCustomerReceived(Boolean(t.customerReceived));
    setEditNotes(t.notes || '');
  };

  const handleSaveTicketEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTicket) return;
    const prevPaidCents = Number(editingTicket.customerPaidCents || 0);
    const nextPaidCents = Money.toCents(Number(editTotalPaid) || 0);
    const addPaymentCents = Math.max(0, nextPaidCents - prevPaidCents);
    const res = await POSBridge.trade.updateRepairTicket({
      storeId: activeStoreId,
      ticketId: editingTicket.id,
      thirdPartyVendor: editVendor.trim() || undefined,
      ...(canViewCostPrice ? { thirdPartyCostCents: Money.toCents(Number(editThirdPartyCost) || 0) } : {}),
      customerChargeCents: Money.toCents(Number(editCustomerCharge) || 0),
      addCustomerPaymentCents: addPaymentCents,
      status: editCustomerReceived ? 'DELIVERED_TO_CUSTOMER' : editStatus,
      customerReceived: editCustomerReceived,
      notes: editNotes.trim() || undefined
    });
    if (res?.success) {
      showBanner('success', `Repair Ticket ${editingTicket.ticketNumber} updated.`);
      const code = editingTicket.repairBarcode;
      setEditingTicket(null);
      await loadTickets();
      if (inspectedTicket?.id === editingTicket.id && code) {
        await handleScanLookup(code);
      }
    } else {
      showBanner('error', res?.error || 'Update failed.');
    }
  };

  const handleQuickStatus = async (t: any, nextStatus: string, markReceived = false) => {
    const balanceDue = Math.max(0, Number(t.customerChargeCents || 0) - Number(t.customerPaidCents || 0));
    const res = await POSBridge.trade.updateRepairTicket({
      storeId: activeStoreId,
      ticketId: t.id,
      status: nextStatus,
      customerReceived: markReceived,
      ...(markReceived && balanceDue > 0 ? { addCustomerPaymentCents: balanceDue } : {})
    });
    if (res?.success) {
      showBanner('success', `Ticket ${t.ticketNumber} marked as ${REPAIR_STATUS_META[nextStatus]?.label || nextStatus}.`);
      await loadTickets();
      if (inspectedTicket?.id === t.id) {
        await handleScanLookup(t.repairBarcode);
      }
    } else {
      showBanner('error', res?.error || 'Could not update ticket.');
    }
  };

  const handlePrintRepairBarcodeSticker = async (t: any) => {
    const svg = renderBarcodeSvgMarkup(t.repairBarcode, { height: 48, fontSize: 10 });
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>
      @page { size: 70mm 45mm; margin: 2mm; }
      body { margin: 0; font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; }
      .tag { border: 1.5px solid #0f172a; border-radius: 5px; padding: 5px 7px; }
      .top { display: flex; justify-content: space-between; font-size: 9px; font-weight: 800; }
      .dev { font-size: 10px; font-weight: 800; margin-top: 2px; }
      .issue { font-size: 8.5px; color: #1e293b; margin-top: 2px; border-top: 1px dashed #cbd5e1; padding-top: 2px; }
      .bc { text-align: center; margin-top: 3px; }
    </style></head><body>
      <div class="tag">
        <div class="top">
          <span>REPAIR ${escHtml(t.ticketNumber)}</span>
          <span>QTY: ${escHtml(t.quantity || 1)}</span>
        </div>
        <div class="dev">${escHtml(t.deviceName)} ${t.deviceSerial ? `(S/N: ${escHtml(t.deviceSerial)})` : ''}</div>
        <div style="font-size:8px;color:#475569;">Customer: ${escHtml(t.customerName)} ${t.customerPhone ? `• ${escHtml(t.customerPhone)}` : ''}</div>
        <div class="issue"><strong>Issue:</strong> ${escHtml(t.issueDescription)}</div>
        <div class="bc">${svg}</div>
      </div>
    </body></html>`;
    const res = await POSBridge.trade.printA4Html({ html });
    if (!res?.success && res?.error) {
      showBanner('error', res.error);
    }
  };

  const sentCount = tickets.filter((t) => t.status === 'SENT_TO_THIRD_PARTY').reduce((acc, t) => acc + (Number(t.quantity) || 1), 0);
  const readyCount = tickets.filter((t) => t.status === 'REPAIRED_READY').reduce((acc, t) => acc + (Number(t.quantity) || 1), 0);
  const deliveredCount = tickets.filter((t) => t.customerReceived || t.status === 'DELIVERED_TO_CUSTOMER').reduce((acc, t) => acc + (Number(t.quantity) || 1), 0);
  const totalVendorCost = tickets.reduce((acc, t) => acc + (Number(t.thirdPartyCostCents) || 0), 0);
  const totalCustomerCharge = tickets.reduce((acc, t) => acc + (Number(t.customerChargeCents) || 0), 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '4px 0' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Wrench size={20} color="var(--accent-indigo)" />
            <span>Customer &amp; 3rd-Party Repairs</span>
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
            Track customer laptops &amp; PC parts sent to 3rd-party repair labs, generate scannable repair barcodes with issue details, and track 3rd-party cost vs customer charges.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" className="btn-secondary" onClick={loadTickets} disabled={isLoading}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button type="button" className="btn-primary" onClick={() => setIsCreateOpen(true)}>
            <Plus size={15} /> New Repair Intake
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

      {/* KPI Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '12px' }}>
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px 16px' }}>
          <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Sent to 3rd Party</div>
          <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: '#f59e0b', marginTop: '4px' }}>{sentCount} units</div>
        </div>
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px 16px' }}>
          <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Repaired &amp; Ready</div>
          <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: '#06b6d4', marginTop: '4px' }}>{readyCount} units</div>
        </div>
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px 16px' }}>
          <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Customer Received</div>
          <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: '#10b981', marginTop: '4px' }}>{deliveredCount} units</div>
        </div>
        {canViewCostPrice && (
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '14px 16px' }}>
            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Net Repair Margin</div>
            <div className="mono" style={{ fontSize: '19px', fontWeight: 800, color: '#10b981', marginTop: '4px' }}>
              {Money.formatPKR(totalCustomerCharge - totalVendorCost)}
            </div>
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
              Charged {Money.formatPKR(totalCustomerCharge)} • 3rd-Party {Money.formatPKR(totalVendorCost)}
            </div>
          </div>
        )}
      </div>

      {/* Scan Repair Barcode Box */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-accent)',
        borderRadius: '12px',
        padding: '16px 18px',
        boxShadow: 'var(--shadow-card)'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, fontSize: '13px' }}>
            <ScanBarcode size={16} color="var(--accent-indigo)" />
            <span>Scan Repair Barcode to View Issue Description &amp; Status</span>
          </div>
          <span style={{ fontSize: '11px', color: 'var(--accent-emerald)', fontWeight: 700 }}>Scanner Gun Active</span>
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
            placeholder="Scan repair barcode (28...) or enter ticket # (RPR-...)..."
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            style={{ flex: 1 }}
          />
          <button type="submit" className="btn-primary" style={{ padding: '0 20px' }}>
            <Search size={14} /> Lookup Repair
          </button>
        </form>

        {inspectedTicket && (
          <div style={{
            marginTop: '14px',
            padding: '16px',
            borderRadius: '10px',
            backgroundColor: 'var(--bg-surface-elevated)',
            border: '1px solid var(--border-subtle)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <div style={{ fontSize: '15px', fontWeight: 800 }}>
                  {inspectedTicket.deviceName} <span className="mono" style={{ fontSize: '12px', color: 'var(--text-muted)' }}>({inspectedTicket.ticketNumber})</span>
                </div>
                <div className="mono" style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  Barcode: <strong>{inspectedTicket.repairBarcode}</strong> • Qty: <strong>{inspectedTicket.quantity}</strong>
                  {inspectedTicket.deviceSerial ? ` • S/N: ${inspectedTicket.deviceSerial}` : ''}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <span style={{
                  padding: '4px 10px',
                  borderRadius: '999px',
                  fontSize: '11px',
                  fontWeight: 800,
                  backgroundColor: REPAIR_STATUS_META[inspectedTicket.status]?.bg,
                  color: REPAIR_STATUS_META[inspectedTicket.status]?.color,
                  border: `1px solid ${REPAIR_STATUS_META[inspectedTicket.status]?.border}`
                }}>
                  {REPAIR_STATUS_META[inspectedTicket.status]?.label || inspectedTicket.status}
                </span>
                <button type="button" className="btn-secondary" style={{ padding: '5px 10px', fontSize: '11.5px' }} onClick={() => handlePrintRepairBarcodeSticker(inspectedTicket)}>
                  <Printer size={13} /> Print Repair Barcode
                </button>
                <button type="button" className="btn-primary" style={{ padding: '5px 12px', fontSize: '11.5px' }} onClick={() => openEditModal(inspectedTicket)}>
                  Update / Deliver
                </button>
                <button type="button" onClick={() => setInspectedTicket(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                  <X size={16} />
                </button>
              </div>
            </div>

            <div style={{
              marginTop: '12px',
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)'
            }}>
              <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--accent-indigo)', textTransform: 'uppercase' }}>Recorded Issue Description</div>
              <div style={{ fontSize: '13px', fontWeight: 600, marginTop: '3px', color: 'var(--text-primary)' }}>
                {inspectedTicket.issueDescription}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', marginTop: '10px' }}>
              <div style={{ padding: '9px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Customer</div>
                <div style={{ fontWeight: 700, fontSize: '12.5px', marginTop: '2px' }}>{inspectedTicket.customerName}</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{inspectedTicket.customerPhone || 'No phone'}</div>
              </div>
              <div style={{ padding: '9px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>3rd-Party Lab / Vendor</div>
                <div style={{ fontWeight: 700, fontSize: '12.5px', marginTop: '2px' }}>{inspectedTicket.thirdPartyVendor || 'Not assigned yet'}</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  {inspectedTicket.sentToVendorAt ? `Sent: ${new Date(inspectedTicket.sentToVendorAt).toLocaleDateString('en-PK')}` : 'At shop'}
                </div>
              </div>
              <div style={{ padding: '9px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Charges &amp; Payment</div>
                <div className="mono" style={{ fontWeight: 800, fontSize: '12.5px', marginTop: '2px', color: 'var(--price-text)' }}>
                  Customer Charge: {Money.formatPKR(inspectedTicket.customerChargeCents || 0)}
                </div>
                <div className="mono" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                  Paid: {Money.formatPKR(inspectedTicket.totalPaidCents || 0)}
                  {canViewCostPrice ? ` • 3rd-Party Cost: ${Money.formatPKR(inspectedTicket.thirdPartyCostCents || 0)}` : ''}
                </div>
              </div>
              <div style={{ padding: '9px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Customer Handover</div>
                <div style={{ fontWeight: 800, fontSize: '12.5px', marginTop: '2px', color: inspectedTicket.customerReceived ? '#10b981' : '#f59e0b' }}>
                  {inspectedTicket.customerReceived ? 'Yes — Customer Received' : 'Not Delivered Yet'}
                </div>
                {inspectedTicket.customerReceivedAt && (
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    {new Date(inspectedTicket.customerReceivedAt).toLocaleString('en-PK')}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Tickets Table */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '12px',
        padding: '16px 18px',
        boxShadow: 'var(--shadow-card)'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
          <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: '380px' }}>
            <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              className="form-input"
              style={{ paddingLeft: '34px' }}
              placeholder="Search ticket #, customer, device, issue, 3rd-party lab..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {[
              { id: 'ALL', label: 'All' },
              { id: 'RECEIVED_FROM_CUSTOMER', label: 'At Shop' },
              { id: 'SENT_TO_THIRD_PARTY', label: 'Sent to 3rd Party' },
              { id: 'REPAIRED_READY', label: 'Repaired & Ready' },
              { id: 'DELIVERED_TO_CUSTOMER', label: 'Customer Received' }
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                style={{
                  padding: '6px 11px',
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
        </div>

        <div className="table-container" style={{ boxShadow: 'none' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Ticket / Barcode</th>
                <th>Customer &amp; Device</th>
                <th>Issue Description</th>
                <th>3rd-Party Vendor</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Charge / Cost</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tickets.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)' }}>
                    No repair tickets found. Click &ldquo;+ New Repair Intake&rdquo; when a customer drops off a laptop or PC part.
                  </td>
                </tr>
              ) : (
                tickets.map((t) => {
                  const st = REPAIR_STATUS_META[t.status] || REPAIR_STATUS_META.RECEIVED_FROM_CUSTOMER;
                  return (
                    <tr key={t.id}>
                      <td className="mono" style={{ fontSize: '11.5px' }}>
                        <div style={{ fontWeight: 800 }}>{t.ticketNumber}</div>
                        <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>{t.repairBarcode} • Qty {t.quantity}</div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 700 }}>{t.deviceName}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          {t.customerName} {t.customerPhone ? `• ${t.customerPhone}` : ''}
                        </div>
                      </td>
                      <td style={{ maxWidth: '240px', fontSize: '12px', color: 'var(--text-secondary)' }}>
                        {t.issueDescription}
                      </td>
                      <td style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                        {t.thirdPartyVendor || '—'}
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
                      <td className="mono" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 700, color: 'var(--price-text)' }}>{Money.formatPKR(t.customerChargeCents || 0)}</div>
                        {canViewCostPrice && (
                          <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                            3rd-Party: {Money.formatPKR(t.thirdPartyCostCents || 0)}
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '5px' }}>
                          <button type="button" className="btn-secondary" style={{ padding: '4px 8px', fontSize: '11px' }} onClick={() => handlePrintRepairBarcodeSticker(t)} title="Print Repair Barcode Sticker">
                            <Printer size={12} />
                          </button>
                          {t.status === 'RECEIVED_FROM_CUSTOMER' && (
                            <button type="button" className="btn-secondary" style={{ padding: '4px 8px', fontSize: '11px' }} onClick={() => handleQuickStatus(t, 'SENT_TO_THIRD_PARTY')}>
                              <Truck size={11} /> Send
                            </button>
                          )}
                          {t.status === 'SENT_TO_THIRD_PARTY' && (
                            <button type="button" className="btn-secondary" style={{ padding: '4px 8px', fontSize: '11px' }} onClick={() => handleQuickStatus(t, 'REPAIRED_READY')}>
                              <PackageCheck size={11} /> Ready
                            </button>
                          )}
                          {!t.customerReceived && t.status !== 'DELIVERED_TO_CUSTOMER' && (
                            <button type="button" className="btn-primary" style={{ padding: '4px 8px', fontSize: '11px' }} onClick={() => handleQuickStatus(t, 'DELIVERED_TO_CUSTOMER', true)}>
                              <UserCheck size={11} /> Delivered
                            </button>
                          )}
                          <button type="button" className="btn-secondary" style={{ padding: '4px 8px', fontSize: '11px' }} onClick={() => openEditModal(t)}>
                            Edit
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

      {/* Create Repair Ticket Modal */}
      {isCreateOpen && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '620px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Wrench size={18} color="var(--accent-indigo)" />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>New Customer Repair Intake</h3>
              </div>
              <button type="button" onClick={() => setIsCreateOpen(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateTicket} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Customer Name *</label>
                  <input type="text" required className="form-input" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="e.g. Bilal Ahmed" />
                </div>
                <div className="form-group">
                  <label className="form-label">Customer Phone</label>
                  <input type="text" className="form-input" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="0300-1234567" />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 80px', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Laptop / PC Part Name *</label>
                  <input type="text" required className="form-input" value={deviceName} onChange={(e) => setDeviceName(e.target.value)} placeholder="e.g. Dell Latitude 7420 / RTX 3060 GPU" />
                </div>
                <div className="form-group">
                  <label className="form-label">Mfr Serial #</label>
                  <input type="text" className="form-input mono" value={deviceSerial} onChange={(e) => setDeviceSerial(e.target.value)} placeholder="Optional S/N" />
                </div>
                <div className="form-group">
                  <label className="form-label">Qty *</label>
                  <input type="number" min={1} required className="form-input mono" value={quantity} onChange={(e) => setQuantity(Number(e.target.value) || 1)} />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Issue Description (Linked to Repair Barcode) *</label>
                <textarea
                  required
                  rows={2}
                  className="form-input"
                  value={issueDescription}
                  onChange={(e) => setIssueDescription(e.target.value)}
                  placeholder="e.g. No display on boot, motherboard IC short, hinge broken..."
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">3rd-Party Repair Lab / Technician</label>
                  <input type="text" className="form-input" value={thirdPartyVendor} onChange={(e) => setThirdPartyVendor(e.target.value)} placeholder="e.g. Hafeez Center Lab #14" />
                </div>
                <div className="form-group">
                  <label className="form-label">3rd-Party Phone / Expected Return</label>
                  <input type="date" className="form-input" value={expectedReturnDate} onChange={(e) => setExpectedReturnDate(e.target.value)} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: canViewCostPrice ? '1fr 1fr 1fr' : '1fr 1fr', gap: '12px' }}>
                {canViewCostPrice && (
                  <div className="form-group">
                    <label className="form-label">3rd-Party Cost (PKR)</label>
                    <input type="number" min={0} className="form-input mono" value={thirdPartyCostRupees} onChange={(e) => setThirdPartyCostRupees(e.target.value)} />
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">Customer Charge (PKR)</label>
                  <input type="number" min={0} className="form-input mono" value={customerChargeRupees} onChange={(e) => setCustomerChargeRupees(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">Advance Paid (PKR)</label>
                  <input type="number" min={0} className="form-input mono" value={advancePaidRupees} onChange={(e) => setAdvancePaidRupees(e.target.value)} />
                </div>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
                <input type="checkbox" checked={sentImmediately} onChange={(e) => setSentImmediately(e.target.checked)} />
                <span>Mark as Sent to 3rd Party immediately</span>
              </label>

              <div className="modal-footer" style={{ padding: 0, marginTop: '6px' }}>
                <button type="button" className="btn-secondary" onClick={() => setIsCreateOpen(false)}>Cancel</button>
                <button type="submit" className="btn-primary">Create Ticket &amp; Generate Barcode</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit / Delivery Modal */}
      {editingTicket && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '520px' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>Update Repair — {editingTicket.ticketNumber}</h3>
              <button type="button" onClick={() => setEditingTicket(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveTicketEdit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div className="form-group">
                <label className="form-label">3rd-Party Vendor</label>
                <input type="text" className="form-input" value={editVendor} onChange={(e) => setEditVendor(e.target.value)} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: canViewCostPrice ? '1fr 1fr 1fr' : '1fr 1fr', gap: '10px' }}>
                {canViewCostPrice && (
                  <div className="form-group">
                    <label className="form-label">3rd-Party Cost (PKR)</label>
                    <input type="number" min={0} className="form-input mono" value={editThirdPartyCost} onChange={(e) => setEditThirdPartyCost(e.target.value)} />
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">Customer Charge (PKR)</label>
                  <input type="number" min={0} className="form-input mono" value={editCustomerCharge} onChange={(e) => setEditCustomerCharge(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">Total Paid (PKR)</label>
                  <input type="number" min={0} className="form-input mono" value={editTotalPaid} onChange={(e) => setEditTotalPaid(e.target.value)} />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Status</label>
                <select className="form-select" value={editStatus} onChange={(e) => setEditStatus(e.target.value)}>
                  <option value="RECEIVED_FROM_CUSTOMER">Received at Shop</option>
                  <option value="SENT_TO_THIRD_PARTY">Sent to 3rd Party</option>
                  <option value="REPAIRED_READY">Repaired &amp; Ready for Pickup</option>
                  <option value="DELIVERED_TO_CUSTOMER">Customer Received / Delivered</option>
                  <option value="UNREPAIRABLE">Unrepairable</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
                <input type="checkbox" checked={editCustomerReceived} onChange={(e) => setEditCustomerReceived(e.target.checked)} />
                <span>Customer has received the repaired item</span>
              </label>
              <div className="form-group">
                <label className="form-label">Notes</label>
                <input type="text" className="form-input" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
              </div>
              <div className="modal-footer" style={{ padding: 0 }}>
                <button type="button" className="btn-secondary" onClick={() => setEditingTicket(null)}>Cancel</button>
                <button type="submit" className="btn-primary">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

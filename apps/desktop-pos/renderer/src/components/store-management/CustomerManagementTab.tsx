import React, { useState, useEffect } from 'react';
import { Users, Search, Plus, CreditCard, BookOpen, CheckCircle, X } from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import { PaymentMethod } from '../../../../../../packages/shared-types/src/index.ts';

interface CustomerManagementTabProps {
  user?: any;
  storeId?: string;
  licensePayload?: any;
}

export const CustomerManagementTab: React.FC<CustomerManagementTabProps> = ({ user, storeId }) => {
  const activeStoreId = storeId || user?.storeId;
  const [customers, setCustomers] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Add Customer Modal
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [cnic, setCnic] = useState('');
  const [address, setAddress] = useState('');
  const [creditLimitRupees, setCreditLimitRupees] = useState<number>(25000);

  // Customer Profile, Khata Ledger & Collect Udhaar Payment Modal
  const [selectedCustomer, setSelectedCustomer] = useState<any | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<any[]>([]);
  const [editCreditLimitRupees, setEditCreditLimitRupees] = useState<number>(0);
  const [paymentAmountRupees, setPaymentAmountRupees] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(PaymentMethod.CASH);
  const [paymentNotes, setPaymentNotes] = useState('Khata / Udhaar settlement received');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadData = async () => {
    const custs = await (POSBridge.customers.listAll as any)(searchQuery, activeStoreId);
    setCustomers(custs || []);
  };

  useEffect(() => {
    loadData();
    window.addEventListener('billmate:sync-replicated', loadData);
    return () => window.removeEventListener('billmate:sync-replicated', loadData);
  }, [searchQuery, activeStoreId]);

  const handleOpenAdd = () => {
    setName('');
    setPhone('0300-');
    setCnic('');
    setAddress('');
    setCreditLimitRupees(25000);
    setIsAddModalOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) return;

    try {
      const res = await POSBridge.customers.create({
        storeId: activeStoreId,
        name: name.trim(),
        phone: phone.trim(),
        cnic: cnic.trim() || undefined,
        address: address.trim() || undefined,
        creditLimitCents: Money.toCents(creditLimitRupees)
      });
      if (res?.success === false) {
        alert(`Error creating customer: ${res.error}`);
        return;
      }
      setIsAddModalOpen(false);
      loadData();
    } catch (err: any) {
      alert(`Error creating customer: ${err.message}`);
    }
  };

  const handleOpenProfile = async (cust: any) => {
    setSelectedCustomer(cust);
    setEditCreditLimitRupees(Money.toRupees(cust.creditLimitCents || 0));
    setPaymentAmountRupees(Money.toRupees(cust.currentBalanceCents || 0));
    setStatusMsg(null);
    try {
      const entries = await POSBridge.customers.getLedger(cust.id, 50);
      setLedgerEntries(entries || []);
    } catch {
      setLedgerEntries([]);
    }
  };

  const handleUpdateCreditLimit = async () => {
    if (!selectedCustomer) return;
    const res = await POSBridge.customers.update(selectedCustomer.id, {
      creditLimitCents: Money.toCents(editCreditLimitRupees)
    });
    if (res?.success !== false) {
      setStatusMsg('Credit limit updated.');
      await loadData();
      const refreshed = await POSBridge.customers.getById(selectedCustomer.id);
      if (refreshed) setSelectedCustomer(refreshed);
    }
  };

  const handleCollectUdhaarPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer || paymentAmountRupees <= 0) return;

    const res = await POSBridge.customers.recordPayment({
      storeId: activeStoreId || 'store_default',
      customerId: selectedCustomer.id,
      amountCents: Money.toCents(paymentAmountRupees),
      method: paymentMethod,
      userId: user?.id || 'usr_admin',
      notes: paymentNotes
    });

    if (res?.success !== false) {
      setStatusMsg(`Recorded payment of Rs. ${paymentAmountRupees.toLocaleString()}.`);
      await loadData();
      const refreshed = await POSBridge.customers.getById(selectedCustomer.id);
      if (refreshed) {
        setSelectedCustomer(refreshed);
        setPaymentAmountRupees(Money.toRupees(refreshed.currentBalanceCents || 0));
      }
      const entries = await POSBridge.customers.getLedger(selectedCustomer.id, 50);
      setLedgerEntries(entries || []);
    } else {
      alert(res?.error || 'Failed to record payment.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Search & Actions Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', gap: '12px' }}>
        <div style={{ position: 'relative', flex: 1, maxWidth: '400px' }}>
          <Search size={15} color="var(--text-muted)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="text"
            placeholder="Search customer by name, phone or CNIC..."
            className="form-input"
            style={{ paddingLeft: '36px' }}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <button type="button" className="btn-primary" onClick={handleOpenAdd}>
          <Plus size={15} />
          <span>Add New Customer</span>
        </button>
      </div>

      {/* Customer List Table */}
      <div style={{ flex: 1, overflowY: 'auto', backgroundColor: 'var(--bg-card)', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
        <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>
              <th style={{ textAlign: 'left', padding: '12px 14px' }}>Customer Name</th>
              <th style={{ textAlign: 'left', padding: '12px 14px' }}>Phone / Contact</th>
              <th style={{ textAlign: 'right', padding: '12px 14px' }}>Credit Limit</th>
              <th style={{ textAlign: 'right', padding: '12px 14px' }}>Current Udhaar Balance</th>
              <th style={{ textAlign: 'center', padding: '12px 14px' }}>Loyalty Points</th>
              <th style={{ textAlign: 'center', padding: '12px 14px' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {customers.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                  No registered customers yet. Click "Add New Customer" to enable Udhaar / Khata ledger & loyalty tracking.
                </td>
              </tr>
            ) : (
              customers.map((c) => (
                <tr key={c.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  <td style={{ padding: '12px 14px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div style={{
                        width: '28px',
                        height: '28px',
                        borderRadius: '50%',
                        backgroundColor: 'rgba(99, 102, 241, 0.15)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'var(--accent-indigo)',
                        fontWeight: 700,
                        fontSize: '11px'
                      }}>
                        {(c.name || 'C')[0]}
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{c.name}</div>
                        {c.cnic && <div className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>CNIC: {c.cnic}</div>}
                      </div>
                    </div>
                  </td>

                  <td style={{ padding: '12px 14px' }} className="mono">{c.phone}</td>

                  <td style={{ textAlign: 'right', padding: '12px 14px' }} className="mono">
                    {Money.formatPKR(c.creditLimitCents || 0)}
                  </td>

                  <td style={{ textAlign: 'right', padding: '12px 14px', fontWeight: 700, color: (c.currentBalanceCents || 0) > 0 ? '#ef4444' : '#10b981' }} className="mono">
                    {Money.formatPKR(c.currentBalanceCents || 0)}
                  </td>

                  <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                    <span className="badge badge-cyan">{c.loyaltyPoints || 0} pts</span>
                  </td>

                  <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '4px 10px', fontSize: '11px' }}
                      onClick={() => handleOpenProfile(c)}
                    >
                      <BookOpen size={12} /> Khata & Ledger
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add Customer Modal */}
      {isAddModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <Users size={18} color="var(--accent-cyan)" />
                <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  Register Customer Profile
                </h2>
              </div>
              <button type="button" onClick={() => setIsAddModalOpen(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="modal-body">
              <div className="form-group">
                <label className="form-label">Full Name *</label>
                <input type="text" required placeholder="e.g. Abdul Rasheed" className="form-input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Phone Number *</label>
                  <input type="text" required placeholder="0300-1234567" className="form-input mono" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>

                <div className="form-group">
                  <label className="form-label">Udhaar Credit Limit (PKR)</label>
                  <input type="number" min="0" className="form-input mono" value={creditLimitRupees} onChange={(e) => setCreditLimitRupees(Number(e.target.value))} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">CNIC (Optional)</label>
                  <input type="text" placeholder="35201-1234567-1" className="form-input mono" value={cnic} onChange={(e) => setCnic(e.target.value)} />
                </div>

                <div className="form-group">
                  <label className="form-label">Address / Notes</label>
                  <input type="text" placeholder="Address or area" className="form-input" value={address} onChange={(e) => setAddress(e.target.value)} />
                </div>
              </div>

              <div className="modal-footer" style={{ marginTop: '16px', padding: 0 }}>
                <button type="button" className="btn-secondary" onClick={() => setIsAddModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn-primary" style={{ padding: '8px 20px', fontWeight: 700 }}>Save Profile</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer Khata Ledger & Collect Payment Modal */}
      {selectedCustomer && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '680px', maxHeight: '88vh', overflowY: 'auto' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <BookOpen size={18} color="var(--accent-cyan)" />
                <div>
                  <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0 }}>{selectedCustomer.name} — Khata & Credit Ledger</h2>
                  <span className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{selectedCustomer.phone}</span>
                </div>
              </div>
              <button type="button" onClick={() => setSelectedCustomer(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {statusMsg && (
                <div style={{ padding: '8px 12px', borderRadius: '6px', backgroundColor: 'rgba(16, 185, 129, 0.14)', color: '#10b981', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <CheckCircle size={14} /> <span>{statusMsg}</span>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div style={{ padding: '14px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Outstanding Udhaar Balance</div>
                  <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: (selectedCustomer.currentBalanceCents || 0) > 0 ? '#ef4444' : '#10b981', marginTop: '4px' }}>
                    {Money.formatPKR(selectedCustomer.currentBalanceCents || 0)}
                  </div>
                </div>

                <div style={{ padding: '14px', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '8px' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>Credit Limit (PKR)</div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      type="number"
                      min="0"
                      className="form-input mono"
                      style={{ height: '32px' }}
                      value={editCreditLimitRupees}
                      onChange={(e) => setEditCreditLimitRupees(Number(e.target.value))}
                    />
                    <button type="button" className="btn-secondary" style={{ height: '32px', fontSize: '11px' }} onClick={handleUpdateCreditLimit}>
                      Save Limit
                    </button>
                  </div>
                </div>
              </div>

              {/* Collect Udhaar Payment Form */}
              {(selectedCustomer.currentBalanceCents || 0) > 0 && (
                <form onSubmit={handleCollectUdhaarPayment} style={{ padding: '14px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', borderRadius: '8px', display: 'grid', gridTemplateColumns: '1fr 1fr 1.3fr auto', gap: '8px', alignItems: 'end' }}>
                  <div>
                    <label className="form-label" style={{ fontSize: '11px' }}>Receive Amount (PKR)</label>
                    <input type="number" min="1" required className="form-input mono" style={{ height: '34px' }} value={paymentAmountRupees} onChange={(e) => setPaymentAmountRupees(Number(e.target.value))} />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '11px' }}>Method</label>
                    <select className="form-select" style={{ height: '34px', fontSize: '12px' }} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as any)}>
                      <option value={PaymentMethod.CASH}>Cash</option>
                      <option value={PaymentMethod.BANK_TRANSFER}>Bank / Raast</option>
                      <option value={PaymentMethod.JAZZCASH_QR}>JazzCash / Easypaisa</option>
                    </select>
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '11px' }}>Notes</label>
                    <input type="text" className="form-input" style={{ height: '34px', fontSize: '12px' }} value={paymentNotes} onChange={(e) => setPaymentNotes(e.target.value)} />
                  </div>
                  <button type="submit" className="btn-primary" style={{ height: '34px', padding: '0 14px', fontSize: '12px' }}>
                    <CreditCard size={13} /> Collect
                  </button>
                </form>
              )}

              {/* Ledger Statement Table */}
              <div style={{ maxHeight: '240px', overflowY: 'auto', border: '1px solid var(--border-subtle)', borderRadius: '8px' }}>
                <table style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                      <th style={{ textAlign: 'left', padding: '8px 10px' }}>Date</th>
                      <th style={{ textAlign: 'left', padding: '8px 10px' }}>Type / Notes</th>
                      <th style={{ textAlign: 'right', padding: '8px 10px' }}>Debit (+)</th>
                      <th style={{ textAlign: 'right', padding: '8px 10px' }}>Credit (-)</th>
                      <th style={{ textAlign: 'right', padding: '8px 10px' }}>Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledgerEntries.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>No ledger entries yet.</td>
                      </tr>
                    ) : (
                      ledgerEntries.map((entry: any) => (
                        <tr key={entry.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '8px 10px' }}>{new Date(entry.created_at || entry.createdAt).toLocaleDateString()}</td>
                          <td style={{ padding: '8px 10px' }}>{entry.notes || entry.type || entry.referenceType}</td>
                          <td style={{ textAlign: 'right', padding: '8px 10px', color: '#ef4444' }} className="mono">
                            {(entry.debit_cents || entry.debitCents) > 0 ? Money.formatPKR(entry.debit_cents || entry.debitCents) : '—'}
                          </td>
                          <td style={{ textAlign: 'right', padding: '8px 10px', color: '#10b981' }} className="mono">
                            {(entry.credit_cents || entry.creditCents) > 0 ? Money.formatPKR(entry.credit_cents || entry.creditCents) : '—'}
                          </td>
                          <td style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 700 }} className="mono">
                            {Money.formatPKR(entry.balance_after_cents ?? entry.balanceAfterCents ?? 0)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

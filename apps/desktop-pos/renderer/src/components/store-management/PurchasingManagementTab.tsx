import React, { useState, useEffect, useMemo } from 'react';
import { Truck, Plus, CheckCircle, Trash2, X, Save, AlertTriangle, Layers } from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';

export const PurchasingManagementTab: React.FC<{ user?: any; storeId?: string }> = ({ user, storeId }) => {
  const activeStoreId = storeId || user?.storeId;
  const [vendors, setVendors] = useState<any[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [activeSubTab, setActiveSubTab] = useState<'ORDERS' | 'VENDORS'>('ORDERS');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Add PO Modal
  const [isPOModalOpen, setIsPOModalOpen] = useState(false);
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [poProductId, setPoProductId] = useState('');
  const [poVariantId, setPoVariantId] = useState('');
  const [poQty, setPoQty] = useState(20);
  const [poUnitCostRupees, setPoUnitCostRupees] = useState(100);
  const [expectedDate, setExpectedDate] = useState(new Date().toISOString().slice(0, 10));

  // Add Vendor Modal
  const [isVendorModalOpen, setIsVendorModalOpen] = useState(false);
  const [vName, setVName] = useState('');
  const [vContact, setVContact] = useState('');
  const [vPhone, setVPhone] = useState('');
  const [vCity, setVCity] = useState('Lahore');

  const loadData = async () => {
    const [vends, pos, prods] = await Promise.all([
      (POSBridge.purchasing.getVendors as any)(activeStoreId),
      (POSBridge.purchasing.getPurchaseOrders as any)(activeStoreId),
      POSBridge.products.listAll({ storeId: activeStoreId })
    ]);
    setVendors(vends || []);
    setPurchaseOrders(pos || []);
    setProducts(prods || []);
    if (vends?.length > 0 && !selectedVendorId) setSelectedVendorId(vends[0].id);
    if (prods?.length > 0 && !poProductId) {
      const first = prods[0];
      setPoProductId(first.id);
      setPoVariantId(first.variants?.[0]?.id || '');
      setPoUnitCostRupees(Money.toRupees(first.costPriceCents || 10000));
    }
  };

  useEffect(() => {
    loadData();
    window.addEventListener('billmate:sync-replicated', loadData);
    return () => window.removeEventListener('billmate:sync-replicated', loadData);
  }, [activeSubTab, activeStoreId]);

  const selectedPoProduct = useMemo(
    () => products.find((p) => p.id === poProductId),
    [products, poProductId]
  );

  const handleCreateVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vName.trim()) return;
    await POSBridge.purchasing.createVendor({
      storeId: activeStoreId,
      name: vName.trim(),
      contactPerson: vContact.trim() || vName.trim(),
      phone: vPhone.trim(),
      city: vCity.trim() || 'Lahore'
    });
    setVName('');
    setVContact('');
    setVPhone('');
    setIsVendorModalOpen(false);
    setNotice({ type: 'success', text: `Registered supplier "${vName.trim()}".` });
    loadData();
  };

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    const vend = vendors.find((v) => v.id === selectedVendorId);
    const prod = products.find((p) => p.id === poProductId);
    if (prod?.variants?.length > 0 && !poVariantId) {
      setNotice({ type: 'error', text: 'Please select a specific Size & Colour combination for this apparel item.' });
      return;
    }
    const chosenVar = prod?.variants?.find((v: any) => v.id === poVariantId);
    const items = prod
      ? [
          {
            productId: prod.id,
            variantId: chosenVar?.id || undefined,
            variantName: chosenVar?.variantName || undefined,
            name: chosenVar ? `${prod.name} (${chosenVar.variantName})` : prod.name,
            quantity: poQty,
            unitCostCents: Money.toCents(poUnitCostRupees)
          }
        ]
      : [];
    await POSBridge.purchasing.createPurchaseOrder({
      storeId: activeStoreId,
      vendorId: vend?.id,
      vendorName: vend?.name || 'General Supplier',
      items,
      itemsCount: items.length || 1,
      totalCents: poQty * Money.toCents(poUnitCostRupees),
      expectedDate
    });
    setIsPOModalOpen(false);
    setNotice({ type: 'success', text: 'Purchase Order issued successfully.' });
    loadData();
  };

  const handleReceivePO = async (poId: string) => {
    try {
      const res = await POSBridge.purchasing.receivePurchaseOrder(poId, user?.id);
      if (res?.success === false) {
        setNotice({ type: 'error', text: res.error || 'Failed to receive PO.' });
        return;
      }
      setNotice({ type: 'success', text: 'Purchase Order received and stock balances updated.' });
      loadData();
    } catch (err: any) {
      setNotice({ type: 'error', text: err.message || 'Failed to receive Purchase Order.' });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div className="subtab-nav">
          <button
            type="button"
            className={`btn-subtab ${activeSubTab === 'ORDERS' ? 'active' : ''}`}
            onClick={() => setActiveSubTab('ORDERS')}
          >
            Purchase Orders ({purchaseOrders.length})
          </button>
          <button
            type="button"
            className={`btn-subtab ${activeSubTab === 'VENDORS' ? 'active' : ''}`}
            onClick={() => setActiveSubTab('VENDORS')}
          >
            Suppliers &amp; Vendors ({vendors.length})
          </button>
        </div>

        {activeSubTab === 'ORDERS' ? (
          <button type="button" className="btn-primary" onClick={() => setIsPOModalOpen(true)}>
            <Plus size={14} /> <span>Create Purchase Order</span>
          </button>
        ) : (
          <button type="button" className="btn-primary" onClick={() => setIsVendorModalOpen(true)}>
            <Plus size={14} /> <span>Add Supplier / Vendor</span>
          </button>
        )}
      </div>

      {notice && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: '8px',
            fontSize: '12px',
            fontWeight: 600,
            backgroundColor: notice.type === 'success' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
            border: `1px solid ${notice.type === 'success' ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
            color: notice.type === 'success' ? 'var(--accent-emerald)' : 'var(--accent-rose)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px'
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
            {notice.type === 'success' ? <CheckCircle size={14} /> : <AlertTriangle size={14} />}
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {activeSubTab === 'ORDERS' && (
        <div className="table-container" style={{ flex: 1, overflowY: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>PO Reference #</th>
                <th>Vendor / Supplier</th>
                <th>Ordered Items</th>
                <th style={{ textAlign: 'right' }}>Total Amount</th>
                <th style={{ textAlign: 'center' }}>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {purchaseOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                    No purchase orders yet. Add a vendor first, then issue a Purchase Order to receive stock via GRN.
                  </td>
                </tr>
              ) : (
                purchaseOrders.map((po) => (
                  <tr key={po.id}>
                    <td style={{ fontWeight: 700 }} className="mono">{po.poNumber}</td>
                    <td style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{po.vendorName}</td>
                    <td>
                      {Array.isArray(po.items) && po.items.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          {po.items.map((it: any, idx: number) => (
                            <span key={idx} style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                              <strong>{it.quantity}x</strong> {it.name}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span>{po.itemsCount || 1} item(s)</span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--price-text)' }} className="mono">
                      {Money.formatPKR(po.totalCents)}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <span className={`badge ${po.status === 'RECEIVED' ? 'badge-completed' : 'badge-cyan'}`}>{po.status}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {po.status !== 'RECEIVED' ? (
                        <button type="button" className="btn-secondary" style={{ padding: '5px 12px', fontSize: '11px', color: 'var(--accent-emerald)' }} onClick={() => handleReceivePO(po.id)}>
                          <CheckCircle size={12} /> Receive GRN Stock
                        </button>
                      ) : (
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Stock Received</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {activeSubTab === 'VENDORS' && (
        <div className="table-container" style={{ flex: 1, overflowY: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Supplier Business</th>
                <th>Contact Person</th>
                <th>Phone</th>
                <th>City</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {vendors.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                    No suppliers registered yet. Click &quot;Add Supplier / Vendor&quot; above.
                  </td>
                </tr>
              ) : (
                vendors.map((v) => (
                  <tr key={v.id}>
                    <td style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{v.name}</td>
                    <td style={{ color: 'var(--text-secondary)' }}>{v.contactPerson}</td>
                    <td className="mono">{v.phone || '—'}</td>
                    <td>{v.city || '—'}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn-danger"
                        style={{ padding: '5px 9px' }}
                        onClick={async () => {
                          await POSBridge.purchasing.deleteVendor(v.id);
                          loadData();
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Create PO Modal */}
      {isPOModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Truck size={17} color="var(--accent-cyan)" />
                <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0 }}>Create Purchase Order</h2>
              </div>
              <button type="button" onClick={() => setIsPOModalOpen(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreatePO} className="modal-body">
              <div className="form-group">
                <label className="form-label">Select Supplier / Vendor *</label>
                <select className="form-select" value={selectedVendorId} onChange={(e) => setSelectedVendorId(e.target.value)}>
                  {vendors.length === 0 && <option value="">Default Supplier</option>}
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>{v.name}</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Product to Order *</label>
                <select
                  className="form-select"
                  value={poProductId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setPoProductId(pid);
                    const p = products.find((x) => x.id === pid);
                    if (p) {
                      setPoUnitCostRupees(Money.toRupees(p.costPriceCents || 10000));
                      setPoVariantId(p.variants?.[0]?.id || '');
                    }
                  }}
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
                  ))}
                </select>
              </div>

              {selectedPoProduct?.variants?.length > 0 && (
                <div className="form-group">
                  <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <Layers size={12} color="var(--accent-indigo)" />
                    <span>Select Size &amp; Colour Combination *</span>
                  </label>
                  <select
                    className="form-select"
                    value={poVariantId}
                    onChange={(e) => setPoVariantId(e.target.value)}
                    required
                  >
                    {selectedPoProduct.variants.map((v: any) => (
                      <option key={v.id} value={v.id}>
                        {v.variantName} (Current Stock: {v.currentStock})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Order Quantity *</label>
                  <input type="number" min="1" required className="form-input mono" value={poQty} onChange={(e) => setPoQty(Number(e.target.value))} />
                </div>
                <div className="form-group">
                  <label className="form-label">Unit Cost (PKR) *</label>
                  <input type="number" min="1" required className="form-input mono" value={poUnitCostRupees} onChange={(e) => setPoUnitCostRupees(Number(e.target.value))} />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Expected Delivery Date *</label>
                <input type="date" required className="form-input mono" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '16px' }}>
                <button type="button" className="btn-secondary" onClick={() => setIsPOModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn-primary" style={{ padding: '8px 20px', fontWeight: 700 }}>
                  <Save size={14} /> <span>Issue Purchase Order</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Vendor Modal */}
      {isVendorModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '420px' }}>
            <div className="modal-header">
              <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0 }}>Register Supplier / Vendor</h2>
              <button type="button" onClick={() => setIsVendorModalOpen(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateVendor} className="modal-body">
              <div className="form-group">
                <label className="form-label">Company / Supplier Name *</label>
                <input type="text" required className="form-input" placeholder="e.g. Alkaram Textile Mills" value={vName} onChange={(e) => setVName(e.target.value)} autoFocus />
              </div>
              <div className="form-group">
                <label className="form-label">Contact Person</label>
                <input type="text" className="form-input" placeholder="e.g. Tariq Mehmood" value={vContact} onChange={(e) => setVContact(e.target.value)} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Phone</label>
                  <input type="text" className="form-input mono" placeholder="0300-1234567" value={vPhone} onChange={(e) => setVPhone(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="form-label">City</label>
                  <input type="text" className="form-input" value={vCity} onChange={(e) => setVCity(e.target.value)} />
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '14px' }}>
                <button type="button" className="btn-secondary" onClick={() => setIsVendorModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn-primary">Save Supplier</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

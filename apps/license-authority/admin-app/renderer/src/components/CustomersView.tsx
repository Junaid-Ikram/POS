import React, { useState } from 'react';
import { Store, MapPin, Pencil, Trash2, Building2, FileBadge, X, AlertTriangle } from 'lucide-react';
import { AuthorityApiClient } from '../api/authority-api.ts';

interface CustomersViewProps {
  customers: any[];
  businesses: any[];
  licenses: any[];
  onRefresh: () => void;
  onIssueLicenseForCustomer?: (customerId: string, businessId?: string) => void;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

export const CustomersView: React.FC<CustomersViewProps> = ({
  customers,
  businesses,
  licenses,
  onRefresh,
  onIssueLicenseForCustomer,
  onNotify
}) => {
  const [showAddCustomerModal, setShowAddCustomerModal] = useState(false);
  const [showAddBusinessModal, setShowAddBusinessModal] = useState(false);
  const [selectedCustomerIdForBiz, setSelectedCustomerIdForBiz] = useState('');

  // Form states
  const [newCustName, setNewCustName] = useState('');
  const [newCustEmail, setNewCustEmail] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustCity, setNewCustCity] = useState('');
  const [newCustVertical, setNewCustVertical] = useState('computer_laptop');
  const [custLoading, setCustLoading] = useState(false);
  const [custError, setCustError] = useState<string | null>(null);

  // Business form states
  const [newBizName, setNewBizName] = useState('');
  const [newBizVertical, setNewBizVertical] = useState('grocery');
  const [bizLoading, setBizLoading] = useState(false);
  const [bizError, setBizError] = useState<string | null>(null);

  // Edit & Delete Customer / Outlet modal states (no native alert/confirm)
  const [editingCust, setEditingCust] = useState<any | null>(null);
  const [editCustError, setEditCustError] = useState<string | null>(null);
  const [editingBiz, setEditingBiz] = useState<any | null>(null);
  const [editBizError, setEditBizError] = useState<string | null>(null);

  const [deletingCust, setDeletingCust] = useState<any | null>(null);
  const [confirmCascadeCust, setConfirmCascadeCust] = useState(false);
  const [deleteCustLoading, setDeleteCustLoading] = useState(false);
  const [deleteCustError, setDeleteCustError] = useState<string | null>(null);

  const [deletingBiz, setDeletingBiz] = useState<any | null>(null);
  const [confirmCascadeBiz, setConfirmCascadeBiz] = useState(false);
  const [deleteBizLoading, setDeleteBizLoading] = useState(false);
  const [deleteBizError, setDeleteBizError] = useState<string | null>(null);

  const handleUpdateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCust) return;
    setEditCustError(null);
    try {
      await AuthorityApiClient.updateCustomer(editingCust.id, {
        name: editingCust.name,
        city: editingCust.city,
        phone: editingCust.phone,
        email: editingCust.email
      });
      setEditingCust(null);
      onNotify?.('success', `Customer "${editingCust.name}" updated.`);
      onRefresh();
    } catch (err: any) {
      setEditCustError(err.message || 'Failed to update customer.');
    }
  };

  const openDeleteCustomerModal = (cust: any) => {
    setDeletingCust(cust);
    setConfirmCascadeCust(false);
    setDeleteCustError(null);
  };

  const executeDeleteCustomer = async () => {
    if (!deletingCust) return;
    const activeCount = licenses.filter((l) => l.customerId === deletingCust.id && l.status === 'ACTIVE').length;
    if (activeCount > 0 && !confirmCascadeCust) {
      setDeleteCustError('Please check the confirmation box below to revoke active license(s) and delete this customer.');
      return;
    }
    setDeleteCustLoading(true);
    setDeleteCustError(null);
    try {
      await AuthorityApiClient.deleteCustomer(deletingCust.id, activeCount > 0 && confirmCascadeCust);
      const deletedName = deletingCust.name;
      setDeletingCust(null);
      onNotify?.('success', `Customer "${deletedName}" and associated outlets removed.`);
      onRefresh();
    } catch (err: any) {
      setDeleteCustError(err.message || 'Cannot delete customer.');
    } finally {
      setDeleteCustLoading(false);
    }
  };

  const handleUpdateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBiz) return;
    setEditBizError(null);
    try {
      await AuthorityApiClient.updateBusiness(editingBiz.id, {
        name: editingBiz.name,
        vertical: editingBiz.vertical
      });
      setEditingBiz(null);
      onNotify?.('success', `Outlet "${editingBiz.name}" updated.`);
      onRefresh();
    } catch (err: any) {
      setEditBizError(err.message || 'Failed to update outlet.');
    }
  };

  const openDeleteBusinessModal = (biz: any) => {
    setDeletingBiz(biz);
    setConfirmCascadeBiz(false);
    setDeleteBizError(null);
  };

  const executeDeleteBusiness = async () => {
    if (!deletingBiz) return;
    const activeCount = licenses.filter((l) => l.businessId === deletingBiz.id && l.status === 'ACTIVE').length;
    if (activeCount > 0 && !confirmCascadeBiz) {
      setDeleteBizError('Please check the confirmation box below to revoke bound active license(s) and delete this outlet.');
      return;
    }
    setDeleteBizLoading(true);
    setDeleteBizError(null);
    try {
      await AuthorityApiClient.deleteBusiness(deletingBiz.id, activeCount > 0 && confirmCascadeBiz);
      const deletedName = deletingBiz.name;
      setDeletingBiz(null);
      onNotify?.('success', `Outlet "${deletedName}" removed.`);
      onRefresh();
    } catch (err: any) {
      setDeleteBizError(err.message || 'Cannot delete outlet.');
    } finally {
      setDeleteBizLoading(false);
    }
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName.trim() || !newCustCity.trim() || !newCustPhone.trim()) {
      setCustError('Name, Phone Number, and City are required.');
      return;
    }
    setCustLoading(true);
    setCustError(null);
    try {
      const createdCust = await AuthorityApiClient.createCustomer({
        name: newCustName.trim(),
        email: newCustEmail.trim(),
        phone: newCustPhone.trim(),
        city: newCustCity.trim()
      });

      // Automatically create a default outlet with the explicitly selected Business Type
      await AuthorityApiClient.createBusiness({
        customerId: createdCust.id,
        name: `${newCustName.trim()} Store`,
        vertical: newCustVertical
      });

      setNewCustName('');
      setNewCustEmail('');
      setNewCustPhone('');
      setNewCustCity('');
      setShowAddCustomerModal(false);
      onRefresh();
    } catch (err: any) {
      setCustError(err.message || 'Failed to create customer.');
    } finally {
      setCustLoading(false);
    }
  };

  const handleCreateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBizName.trim() || !selectedCustomerIdForBiz) {
      setBizError('Outlet name and Customer selection are required.');
      return;
    }
    setBizLoading(true);
    setBizError(null);
    try {
      await AuthorityApiClient.createBusiness({
        customerId: selectedCustomerIdForBiz,
        name: newBizName.trim(),
        vertical: newBizVertical
      });
      setNewBizName('');
      setShowAddBusinessModal(false);
      onRefresh();
    } catch (err: any) {
      setBizError(err.message || 'Failed to create business outlet.');
    } finally {
      setBizLoading(false);
    }
  };

  return (
    <div>
      {/* Header bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        <div>
          <h2 style={{ fontSize: '18px', fontWeight: 700, margin: 0 }}>Registered Customers & Merchant Outlets</h2>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '4px 0 0 0' }}>
            Manage merchant accounts, store branches, and issue tailored commercial licenses.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            className="btn btn-secondary"
            onClick={() => {
              setSelectedCustomerIdForBiz(customers[0]?.id || '');
              setShowAddBusinessModal(true);
            }}
          >
            + Add Business Outlet
          </button>
          <button className="btn btn-primary" onClick={() => setShowAddCustomerModal(true)}>
            + Add New Customer
          </button>
        </div>
      </div>

      {/* Customer List Cards */}
      {customers.length === 0 ? (
        <div className="card" style={{ padding: '48px', textAlign: 'center', color: 'var(--text-muted)' }}>
          <div style={{ marginBottom: '12px', display: 'flex', justifyContent: 'center' }}><Store size={36} color="var(--accent-primary)" /></div>
          <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '8px' }}>
            No Registered Customers Yet
          </div>
          <p style={{ fontSize: '13px', maxWidth: '400px', margin: '0 auto 20px auto' }}>
            The database is clean and empty. Click "+ Add New Customer" to register your first merchant.
          </p>
          <button className="btn btn-primary" onClick={() => setShowAddCustomerModal(true)}>
            + Add New Customer
          </button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(420px, 1fr))', gap: '18px' }}>
          {customers.map((cust) => {
          const custBusinesses = businesses.filter((b) => b.customerId === cust.id);
          const custLicenses = licenses.filter((l) => l.customerId === cust.id);
          const activeLicenses = custLicenses.filter((l) => l.status === 'ACTIVE');

          return (
            <div
              key={cust.id}
              className="card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                padding: '20px',
                border: '1px solid var(--border-subtle)',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-surface)'
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)' }}>
                      {cust.name}
                    </div>
                    <div style={{ fontSize: '12px', color: '#60a5fa', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><MapPin size={12} /> {cust.city}</span>
                      <span>•</span>
                      <span>ID: <code className="mono">{cust.id}</code></span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span className={`badge ${activeLicenses.length > 0 ? 'badge-active' : 'badge-suspended'}`}>
                      {activeLicenses.length > 0 ? `${activeLicenses.length} Active License(s)` : 'No Active License'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '5px 7px', fontSize: '11px', display: 'inline-flex', alignItems: 'center' }}
                      title="Edit Customer"
                      onClick={() => { setEditCustError(null); setEditingCust({ ...cust }); }}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{ padding: '5px 7px', fontSize: '11px', display: 'inline-flex', alignItems: 'center' }}
                      title="Delete Customer"
                      onClick={() => openDeleteCustomerModal(cust)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {/* Contact details */}
                <div style={{ marginTop: '14px', padding: '10px 14px', backgroundColor: 'var(--bg-app)', borderRadius: '6px', fontSize: '12px', color: 'var(--text-secondary)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Phone:</span>
                    <span className="mono" style={{ color: 'var(--text-primary)' }}>{cust.phone || 'N/A'}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Email:</span>
                    <span style={{ color: 'var(--text-primary)' }}>{cust.email || 'N/A'}</span>
                  </div>
                </div>

                {/* Business Outlets */}
                <div style={{ marginTop: '14px' }}>
                  <div style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600, letterSpacing: '0.05em', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Building2 size={13} /> Outlets & Branches ({custBusinesses.length})
                  </div>
                  {custBusinesses.length === 0 ? (
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                      No registered outlets yet.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {custBusinesses.map((biz) => (
                        <div
                          key={biz.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            padding: '8px 12px',
                            backgroundColor: 'var(--bg-surface)',
                            borderRadius: '6px',
                            border: '1px solid var(--border-subtle)',
                            fontSize: '12px'
                          }}
                        >
                          <span style={{ fontWeight: 600 }}>{biz.name}</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span className="badge badge-plan" style={{ textTransform: 'capitalize' }}>
                              {biz.vertical || 'grocery'}
                            </span>
                            <button
                              type="button"
                              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center' }}
                              title="Edit Outlet"
                              onClick={() => { setEditBizError(null); setEditingBiz({ ...biz }); }}
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', display: 'inline-flex', alignItems: 'center' }}
                              title="Delete Outlet"
                              onClick={() => openDeleteBusinessModal(biz)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Action buttons */}
              <div style={{ marginTop: '18px', paddingTop: '14px', borderTop: '1px solid var(--border-subtle)', display: 'flex', gap: '8px' }}>
                <button
                  className="btn btn-secondary"
                  style={{ flex: 1, fontSize: '12px', padding: '6px 10px' }}
                  onClick={() => {
                    setSelectedCustomerIdForBiz(cust.id);
                    setShowAddBusinessModal(true);
                  }}
                >
                  + Add Outlet
                </button>
                <button
                  className="btn btn-primary"
                  style={{ flex: 1, fontSize: '12px', padding: '6px 10px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  onClick={() => {
                    if (onIssueLicenseForCustomer) {
                      onIssueLicenseForCustomer(cust.id, custBusinesses[0]?.id);
                    }
                  }}
                >
                  <FileBadge size={14} /> Issue License
                </button>
              </div>
            </div>
          );
        })}
        </div>
      )}

      {/* Modal: Add Customer */}
      {showAddCustomerModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '460px' }}>
            <div className="modal-header">
              <h2 style={{ fontSize: '15px', fontWeight: 700 }}>Add New Customer Account</h2>
              <button
                onClick={() => setShowAddCustomerModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
              >
                <X size={16} />
              </button>
            </div>

            {custError && (
              <div style={{ margin: '14px 20px 0', padding: '8px 12px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '6px', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <AlertTriangle size={14} /> <span>{custError}</span>
              </div>
            )}

            <form onSubmit={handleCreateCustomer} className="modal-body">
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Customer / Business Owner Name *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Hassan Shafiq / Abdul Majid"
                  value={newCustName}
                  onChange={(e) => setNewCustName(e.target.value)}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">City / Region *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Lahore, Karachi, Islamabad"
                  value={newCustCity}
                  onChange={(e) => setNewCustCity(e.target.value)}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">WhatsApp / Phone Number</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. +92 300 1234567"
                  value={newCustPhone}
                  onChange={(e) => setNewCustPhone(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Email Address</label>
                <input
                  type="email"
                  className="form-input"
                  placeholder="e.g. owner@hasmart.pk"
                  value={newCustEmail}
                  onChange={(e) => setNewCustEmail(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label className="form-label">Assigned Business Type *</label>
                <select
                  className="form-select"
                  value={newCustVertical}
                  onChange={(e) => setNewCustVertical(e.target.value)}
                >
                  <option value="computer_laptop">Computer & Laptop Shops</option>
                  <option value="electronics_appliances">Electronic & Home Appliances</option>
                  <option value="electrical_sanitary">Electrical & Sanitary Supplies</option>
                  <option value="solar_inverter">Solar Solutions & Inverters</option>
                  <option value="grocery">Grocery & Supermarket</option>
                  <option value="restaurant">Restaurant & Cafe</option>
                  <option value="pharmacy">Pharmacy</option>
                  <option value="boutique">Boutique & Apparel</option>
                  <option value="general_retail">General Retail</option>
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowAddCustomerModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={custLoading}>
                  {custLoading ? 'Saving Customer...' : 'Create Customer & Outlet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Business Outlet */}
      {showAddBusinessModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '460px' }}>
            <div className="modal-header">
              <h2 style={{ fontSize: '15px', fontWeight: 700 }}>Add Store Branch / Outlet</h2>
              <button
                onClick={() => setShowAddBusinessModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
              >
                <X size={16} />
              </button>
            </div>

            {bizError && (
              <div style={{ margin: '14px 20px 0', padding: '8px 12px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '6px', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <AlertTriangle size={14} /> <span>{bizError}</span>
              </div>
            )}

            <form onSubmit={handleCreateBusiness} className="modal-body">
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Owner / Customer *</label>
                <select
                  className="form-select"
                  value={selectedCustomerIdForBiz}
                  onChange={(e) => setSelectedCustomerIdForBiz(e.target.value)}
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.city})
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Outlet / Branch Name *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. HasMart Supermarket (Gulberg Branch)"
                  value={newBizName}
                  onChange={(e) => setNewBizName(e.target.value)}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label className="form-label">Business Type</label>
                <select
                  className="form-select"
                  value={newBizVertical}
                  onChange={(e) => setNewBizVertical(e.target.value)}
                >
                  <option value="grocery">Grocery & Supermarket</option>
                  <option value="restaurant">Restaurant & Cafe</option>
                  <option value="pharmacy">Pharmacy & Medical</option>
                  <option value="boutique">Boutique & Apparel</option>
                  <option value="computer_laptop">Computer & Laptop Shops</option>
                  <option value="electronics_appliances">Electronic & Home Appliances</option>
                  <option value="electrical_sanitary">Electrical & Sanitary Supplies</option>
                  <option value="solar_inverter">Solar Solutions & Inverters</option>
                  <option value="general_retail">General Retail</option>
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowAddBusinessModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={bizLoading}>
                  {bizLoading ? 'Adding Outlet...' : 'Add Store Outlet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Customer */}
      {editingCust && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '460px' }}>
            <div className="modal-header">
              <h2 style={{ fontSize: '15px', fontWeight: 700 }}>Edit Customer Account</h2>
              <button onClick={() => setEditingCust(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}><X size={16} /></button>
            </div>
            {editCustError && (
              <div style={{ margin: '14px 20px 0', padding: '8px 12px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '6px', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <AlertTriangle size={14} /> <span>{editCustError}</span>
              </div>
            )}
            <form onSubmit={handleUpdateCustomer} className="modal-body">
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Customer Name *</label>
                <input type="text" className="form-input" value={editingCust.name} onChange={(e) => setEditingCust({ ...editingCust, name: e.target.value })} required />
              </div>
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">City *</label>
                <input type="text" className="form-input" value={editingCust.city} onChange={(e) => setEditingCust({ ...editingCust, city: e.target.value })} required />
              </div>
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Phone</label>
                <input type="text" className="form-input" value={editingCust.phone || ''} onChange={(e) => setEditingCust({ ...editingCust, phone: e.target.value })} />
              </div>
              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label className="form-label">Email</label>
                <input type="email" className="form-input" value={editingCust.email || ''} onChange={(e) => setEditingCust({ ...editingCust, email: e.target.value })} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setEditingCust(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Business Outlet */}
      {editingBiz && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '440px' }}>
            <div className="modal-header">
              <h2 style={{ fontSize: '15px', fontWeight: 700 }}>Edit Store Outlet</h2>
              <button onClick={() => setEditingBiz(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}><X size={16} /></button>
            </div>
            {editBizError && (
              <div style={{ margin: '14px 20px 0', padding: '8px 12px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '6px', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <AlertTriangle size={14} /> <span>{editBizError}</span>
              </div>
            )}
            <form onSubmit={handleUpdateBusiness} className="modal-body">
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Outlet / Branch Name *</label>
                <input type="text" className="form-input" value={editingBiz.name} onChange={(e) => setEditingBiz({ ...editingBiz, name: e.target.value })} required />
              </div>
              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label className="form-label">Business Type (Authoritative — Zero Data Loss)</label>
                <select className="form-select" value={editingBiz.vertical || 'grocery'} onChange={(e) => setEditingBiz({ ...editingBiz, vertical: e.target.value })}>
                  <option value="grocery">Grocery & Supermarket</option>
                  <option value="restaurant">Restaurant & Cafe</option>
                  <option value="pharmacy">Pharmacy & Medical</option>
                  <option value="boutique">Boutique & Apparel</option>
                  <option value="computer_laptop">Computer & Laptop Shops</option>
                  <option value="electronics_appliances">Electronic & Home Appliances</option>
                  <option value="electrical_sanitary">Electrical & Sanitary Supplies</option>
                  <option value="solar_inverter">Solar Solutions & Inverters</option>
                  <option value="general_retail">General Retail</option>
                </select>
                {editingBiz.vertical === 'trade_electronics' && (
                  <div style={{ marginTop: '6px', fontSize: '11px', color: '#f59e0b' }}>
                    Legacy "Electronic Store" detected. Select one of the 4 independent business types above to migrate cleanly without data loss.
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setEditingBiz(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Outlet</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Delete Customer Confirmation */}
      {deletingCust && (() => {
        const custOutlets = businesses.filter((b) => b.customerId === deletingCust.id);
        const custLics = licenses.filter((l) => l.customerId === deletingCust.id);
        const activeLics = custLics.filter((l) => l.status === 'ACTIVE');
        return (
          <div className="modal-overlay">
            <div className="modal-content" style={{ maxWidth: '480px' }}>
              <div className="modal-header">
                <h2 style={{ fontSize: '15px', fontWeight: 700, color: '#ef4444', margin: 0, display: 'flex', alignItems: 'center', gap: '7px' }}>
                  <Trash2 size={16} /> Delete Customer Account
                </h2>
                <button onClick={() => setDeletingCust(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}><X size={16} /></button>
              </div>
              <div className="modal-body">
                {deleteCustError && (
                  <div style={{ marginBottom: '12px', padding: '9px 12px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '6px', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <AlertTriangle size={14} /> <span>{deleteCustError}</span>
                  </div>
                )}

                <p style={{ fontSize: '13px', color: 'var(--text-primary)', marginTop: 0 }}>
                  Are you sure you want to permanently remove <strong>{deletingCust.name}</strong> ({deletingCust.city})?
                </p>

                <div style={{ padding: '10px 12px', borderRadius: '6px', backgroundColor: 'var(--bg-app)', border: '1px solid var(--border-subtle)', fontSize: '12px', marginBottom: '14px' }}>
                  <div>• Registered Outlets to remove: <strong>{custOutlets.length}</strong></div>
                  <div>• Issued Commercial Licenses: <strong>{custLics.length}</strong> ({activeLics.length} Active)</div>
                </div>

                {activeLics.length > 0 && (
                  <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.35)', marginBottom: '14px', fontSize: '12px' }}>
                    <div style={{ fontWeight: 700, color: '#f59e0b', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <AlertTriangle size={14} /> Active Commercial License Protection
                    </div>
                    <div style={{ color: 'var(--text-secondary)', marginBottom: '10px' }}>
                      This merchant currently holds <strong>{activeLics.length} active license(s)</strong> ({activeLics.map((l) => l.licenseKey).join(', ')}). Deleting will immediately revoke those licenses, release any bound POS terminal seats, and purge sync relay data.
                    </div>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', fontWeight: 600, color: 'var(--text-primary)' }}>
                      <input
                        type="checkbox"
                        checked={confirmCascadeCust}
                        onChange={(e) => {
                          setConfirmCascadeCust(e.target.checked);
                          if (e.target.checked) setDeleteCustError(null);
                        }}
                        style={{ marginTop: '2px' }}
                      />
                      <span>Revoke active license(s), release terminal seats, and permanently delete customer & outlets</span>
                    </label>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setDeletingCust(null)} disabled={deleteCustLoading}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={deleteCustLoading || (activeLics.length > 0 && !confirmCascadeCust)}
                    onClick={executeDeleteCustomer}
                  >
                    {deleteCustLoading ? 'Deleting...' : activeLics.length > 0 ? 'Revoke & Delete Customer' : 'Delete Customer'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal: Delete Outlet Confirmation */}
      {deletingBiz && (() => {
        const bizLics = licenses.filter((l) => l.businessId === deletingBiz.id);
        const activeLics = bizLics.filter((l) => l.status === 'ACTIVE');
        return (
          <div className="modal-overlay">
            <div className="modal-content" style={{ maxWidth: '460px' }}>
              <div className="modal-header">
                <h2 style={{ fontSize: '15px', fontWeight: 700, color: '#ef4444', margin: 0, display: 'flex', alignItems: 'center', gap: '7px' }}>
                  <Trash2 size={16} /> Delete Store Outlet
                </h2>
                <button onClick={() => setDeletingBiz(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}><X size={16} /></button>
              </div>
              <div className="modal-body">
                {deleteBizError && (
                  <div style={{ marginBottom: '12px', padding: '9px 12px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '6px', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <AlertTriangle size={14} /> <span>{deleteBizError}</span>
                  </div>
                )}

                <p style={{ fontSize: '13px', color: 'var(--text-primary)', marginTop: 0 }}>
                  Are you sure you want to delete outlet <strong>{deletingBiz.name}</strong>?
                </p>

                {activeLics.length > 0 && (
                  <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.35)', marginBottom: '14px', fontSize: '12px' }}>
                    <div style={{ fontWeight: 700, color: '#f59e0b', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <AlertTriangle size={14} /> Bound Active License Warning
                    </div>
                    <div style={{ color: 'var(--text-secondary)', marginBottom: '10px' }}>
                      This outlet is bound to <strong>{activeLics.length} active license(s)</strong> ({activeLics.map((l) => l.licenseKey).join(', ')}).
                    </div>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', fontWeight: 600, color: 'var(--text-primary)' }}>
                      <input
                        type="checkbox"
                        checked={confirmCascadeBiz}
                        onChange={(e) => {
                          setConfirmCascadeBiz(e.target.checked);
                          if (e.target.checked) setDeleteBizError(null);
                        }}
                        style={{ marginTop: '2px' }}
                      />
                      <span>Revoke & remove bound license(s) and permanently delete this outlet</span>
                    </label>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setDeletingBiz(null)} disabled={deleteBizLoading}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={deleteBizLoading || (activeLics.length > 0 && !confirmCascadeBiz)}
                    onClick={executeDeleteBusiness}
                  >
                    {deleteBizLoading ? 'Deleting...' : activeLics.length > 0 ? 'Revoke & Delete Outlet' : 'Delete Outlet'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

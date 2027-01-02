import React, { useState } from 'react';
import { User, Check, Copy, Share2, Pencil, Trash2, X, AlertTriangle } from 'lucide-react';
import { AuthorityApiClient } from '../api/authority-api.ts';
import { copyToClipboard } from '../utils/clipboard.ts';

interface LicensesViewProps {
  licenses: any[];
  customers?: any[];
  businesses?: any[];
  devices?: any[];
  onStatusChange: (id: string, status: string) => void;
  onCreateLicense: () => void;
  onRefresh?: () => void;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

export const LicensesView: React.FC<LicensesViewProps> = ({
  licenses,
  customers = [],
  businesses = [],
  devices = [],
  onStatusChange,
  onCreateLicense,
  onRefresh,
  onNotify
}) => {
  const [filterPlan, setFilterPlan] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);
  const [editingLic, setEditingLic] = useState<any | null>(null);
  const [editPlan, setEditPlan] = useState('professional');
  const [editBusinessType, setEditBusinessType] = useState('');
  const [editMaxDevices, setEditMaxDevices] = useState(2);
  const [editMaxBranches, setEditMaxBranches] = useState(1);
  const [editMaxUsers, setEditMaxUsers] = useState(5);
  const [editGraceDays, setEditGraceDays] = useState(30);
  const [editExpiresAt, setEditExpiresAt] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [deletingLic, setDeletingLic] = useState<any | null>(null);
  const [confirmForceLic, setConfirmForceLic] = useState(false);
  const [deleteLicLoading, setDeleteLicLoading] = useState(false);
  const [deleteLicError, setDeleteLicError] = useState<string | null>(null);

  const handleCopyKey = async (key: string, id: string) => {
    const ok = await copyToClipboard(key);
    if (ok) {
      setCopiedKeyId(id);
      setTimeout(() => setCopiedKeyId(null), 2000);
    }
  };

  const openEditModal = (lic: any) => {
    setEditingLic(lic);
    setEditError(null);
    setEditPlan(lic.plan || 'professional');
    const boundBiz = businesses.find((b) => b.id === lic.businessId);
    setEditBusinessType(boundBiz?.vertical || '');
    setEditMaxDevices(lic.maxDevices || 2);
    setEditMaxBranches(lic.maxBranches || 1);
    setEditMaxUsers(lic.maxUsers || 5);
    setEditGraceDays(lic.offlineGraceDays || 30);
    setEditExpiresAt(lic.expiresAt ? new Date(lic.expiresAt).toISOString().slice(0, 10) : '');
    setEditNotes(lic.notes || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLic) return;
    setEditSaving(true);
    setEditError(null);
    try {
      await AuthorityApiClient.updateLicense(editingLic.id, {
        plan: editPlan,
        businessType: editBusinessType || undefined,
        maxDevices: Number(editMaxDevices),
        maxBranches: Number(editMaxBranches),
        maxUsers: Number(editMaxUsers),
        offlineGraceDays: Number(editGraceDays),
        expiresAt: editExpiresAt ? new Date(`${editExpiresAt}T23:59:59.000Z`).toISOString() : editingLic.expiresAt,
        notes: editNotes
      });
      setEditingLic(null);
      onNotify?.('success', `License ${editingLic.licenseKey} updated.`);
      onRefresh?.();
    } catch (err: any) {
      setEditError(err.message || 'Failed to update license.');
    } finally {
      setEditSaving(false);
    }
  };

  const executeDeleteLicense = async () => {
    if (!deletingLic) return;
    if (deletingLic.status === 'ACTIVE' && !confirmForceLic) {
      setDeleteLicError('Please confirm revocation before deleting an active license.');
      return;
    }
    setDeleteLicLoading(true);
    setDeleteLicError(null);
    try {
      await AuthorityApiClient.deleteLicense(deletingLic.id, deletingLic.status === 'ACTIVE' && confirmForceLic);
      const key = deletingLic.licenseKey;
      setDeletingLic(null);
      onNotify?.('success', `License ${key} deleted permanently.`);
      onRefresh?.();
    } catch (err: any) {
      setDeleteLicError(err.message || 'Failed to delete license.');
    } finally {
      setDeleteLicLoading(false);
    }
  };

  const handleShareWhatsApp = (lic: any) => {
    const cust = customers.find((c) => c.id === lic.customerId);
    const biz = businesses.find((b) => b.id === lic.businessId);
    const msg = `*Billmate POS Commercial License Activation*\n\n` +
      `*Customer:* ${cust?.name || 'Valued Merchant'}\n` +
      `*Business Outlet:* ${biz?.name || 'Main Branch'}\n` +
      `*Plan:* ${lic.plan.toUpperCase()} (${lic.billingCycle})\n` +
      `*Authorized Terminals (Seats):* ${lic.maxDevices}\n` +
      `*License Activation Key:*\n\`${lic.licenseKey}\`\n\n` +
      `*How to Activate:* Open Billmate POS on your counter till, paste the 16-character code, and click "Activate Terminal Seat".`;

    const url = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  };

  const filtered = licenses.filter((lic) => {
    if (filterPlan !== 'ALL' && lic.plan !== filterPlan) return false;
    if (filterStatus !== 'ALL' && lic.status !== filterStatus) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const cust = customers.find((c) => c.id === lic.customerId);
      const biz = businesses.find((b) => b.id === lic.businessId);
      return (
        lic.licenseKey.toLowerCase().includes(q) ||
        lic.id.toLowerCase().includes(q) ||
        (cust && cust.name.toLowerCase().includes(q)) ||
        (biz && biz.name.toLowerCase().includes(q)) ||
        (lic.notes && lic.notes.toLowerCase().includes(q))
      );
    }
    return true;
  });

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          <input
            type="text"
            placeholder="Search by customer, business, key or ID..."
            className="form-input"
            style={{ width: '300px' }}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <select
            className="form-select"
            style={{ width: '140px' }}
            value={filterPlan}
            onChange={(e) => setFilterPlan(e.target.value)}
          >
            <option value="ALL">All Plans</option>
            <option value="starter">Starter</option>
            <option value="standard">Standard</option>
            <option value="professional">Professional</option>
            <option value="enterprise">Enterprise</option>
          </select>
          <select
            className="form-select"
            style={{ width: '140px' }}
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="REVOKED">Revoked</option>
            <option value="EXPIRED">Expired</option>
          </select>
        </div>

        <button className="btn btn-primary" onClick={onCreateLicense}>
          + Issue New License
        </button>
      </div>

      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Customer & Outlet</th>
              <th>Business Type</th>
              <th>Activation Code</th>
              <th>Plan</th>
              <th>Status</th>
              <th>Seats (Active / Max)</th>
              <th>Expires At</th>
              <th>Quick Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '32px' }}>
                  {licenses.length === 0 ? 'No commercial licenses issued yet. Click "+ Issue New License" to generate an activation key.' : 'No licenses found matching query.'}
                </td>
              </tr>
            ) : (
              filtered.map((lic) => {
                const cust = customers.find((c) => c.id === lic.customerId);
                const biz = businesses.find((b) => b.id === lic.businessId);
                const activeDevs = devices.filter((d) => d.licenseId === lic.id && d.isActive).length;
                const isFull = activeDevs >= lic.maxDevices;
                const verticalLabelMap: Record<string, string> = {
                  computer_laptop: 'Computer & Laptop Shop',
                  electronics_appliances: 'Electronics & Appliances',
                  electrical_sanitary: 'Electrical & Sanitary',
                  solar_inverter: 'Solar & Inverters',
                  trade_electronics: 'Electronic Store (Legacy)',
                  grocery: 'Grocery / Mart',
                  restaurant: 'Restaurant & Cafe',
                  pharmacy: 'Pharmacy',
                  boutique: 'Boutique & Apparel',
                  general_retail: 'General Retail'
                };
                const rawVert = String(biz?.vertical || 'general_retail').toLowerCase();
                const verticalDisplay = verticalLabelMap[rawVert] || rawVert.replace(/_/g, ' ');

                return (
                  <tr key={lic.id}>
                    <td>
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '13px' }}>
                          {biz?.name || cust?.name || 'Unassigned Merchant'}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <User size={11} /> <span>{cust?.name || 'Unknown'} {cust?.city ? `(${cust.city})` : ''}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-feature" style={{ fontWeight: 700, fontSize: '11px' }}>
                        {verticalDisplay}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span className="mono" style={{ fontWeight: 700, color: 'var(--accent-primary)', fontSize: '13px' }}>
                          {lic.licenseKey}
                        </span>
                        <button
                          type="button"
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            fontSize: '12px',
                            color: copiedKeyId === lic.id ? '#10b981' : 'var(--text-muted)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}
                          title="Copy Activation Code"
                          onClick={() => handleCopyKey(lic.licenseKey, lic.id)}
                        >
                          {copiedKeyId === lic.id ? <><Check size={12} /> Copied</> : <Copy size={13} />}
                        </button>
                      </div>
                      <div className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
                        ID: {lic.id}
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-plan" style={{ textTransform: 'capitalize' }}>
                        {lic.plan}
                      </span>
                    </td>
                    <td>
                      <span className={`badge badge-${lic.status.toLowerCase()}`}>
                        {lic.status}
                      </span>
                    </td>
                    <td>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span className="mono" style={{ fontWeight: 700, color: isFull ? '#f59e0b' : '#10b981' }}>
                            {activeDevs} / {lic.maxDevices}
                          </span>
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Seats</span>
                        </div>
                        <div style={{ width: '80px', height: '4px', backgroundColor: 'var(--border-subtle)', borderRadius: '2px', marginTop: '4px', overflow: 'hidden' }}>
                          <div
                            style={{
                              width: `${Math.min(100, (activeDevs / lic.maxDevices) * 100)}%`,
                              height: '100%',
                              backgroundColor: isFull ? '#f59e0b' : '#3b82f6'
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="mono" style={{ fontSize: '12px' }}>
                      {new Date(lic.expiresAt).toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' })}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                        <button
                          className="btn btn-secondary"
                          style={{
                            padding: '4px 8px',
                            fontSize: '11px',
                            color: '#22c55e',
                            backgroundColor: 'rgba(34, 197, 94, 0.1)',
                            borderColor: 'rgba(34, 197, 94, 0.25)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}
                          title="Share Activation on WhatsApp"
                          onClick={() => handleShareWhatsApp(lic)}
                        >
                          <Share2 size={11} /> WhatsApp
                        </button>

                        <button
                          className="btn btn-secondary"
                          style={{ padding: '4px 8px', fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                          onClick={() => openEditModal(lic)}
                          title="Upgrade Plan, Seats or Extend Expiry"
                        >
                          <Pencil size={11} /> Edit / Extend
                        </button>

                        {lic.status === 'ACTIVE' ? (
                          <>
                            <button
                              className="btn btn-secondary"
                              style={{ padding: '4px 8px', fontSize: '10px' }}
                              onClick={() => onStatusChange(lic.id, 'SUSPENDED')}
                            >
                              Suspend
                            </button>
                            <button
                              className="btn btn-danger"
                              style={{ padding: '4px 8px', fontSize: '10px' }}
                              onClick={() => onStatusChange(lic.id, 'REVOKED')}
                            >
                              Revoke
                            </button>
                          </>
                        ) : (
                          <button
                            className="btn btn-primary"
                            style={{ padding: '4px 8px', fontSize: '10px' }}
                            onClick={() => onStatusChange(lic.id, 'ACTIVE')}
                          >
                            Reactivate
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-danger"
                          style={{ padding: '5px 7px', fontSize: '10px', display: 'inline-flex', alignItems: 'center' }}
                          title="Delete License Record"
                          onClick={() => {
                            setDeletingLic(lic);
                            setConfirmForceLic(false);
                            setDeleteLicError(null);
                          }}
                        >
                          <Trash2 size={12} />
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

      {editingLic && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '500px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0 }}>
                Upgrade / Extend License ({editingLic.licenseKey})
              </h3>
              <button
                type="button"
                onClick={() => setEditingLic(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="modal-body">
              {editError && (
                <div style={{ marginBottom: '12px', padding: '8px 12px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '6px', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <AlertTriangle size={14} /> <span>{editError}</span>
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Tier / Plan</label>
                  <select className="form-select" value={editPlan} onChange={(e) => setEditPlan(e.target.value)}>
                    <option value="starter">Starter</option>
                    <option value="standard">Standard</option>
                    <option value="professional">Professional</option>
                    <option value="enterprise">Enterprise</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Expiry Date</label>
                  <input
                    type="date"
                    className="form-input mono"
                    value={editExpiresAt}
                    onChange={(e) => setEditExpiresAt(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px', marginBottom: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Max Devices</label>
                  <input type="number" min="1" className="form-input mono" value={editMaxDevices} onChange={(e) => setEditMaxDevices(Number(e.target.value))} />
                </div>
                <div className="form-group">
                  <label className="form-label">Max Branches</label>
                  <input type="number" min="1" className="form-input mono" value={editMaxBranches} onChange={(e) => setEditMaxBranches(Number(e.target.value))} />
                </div>
                <div className="form-group">
                  <label className="form-label">Max Users</label>
                  <input type="number" min="1" className="form-input mono" value={editMaxUsers} onChange={(e) => setEditMaxUsers(Number(e.target.value))} />
                </div>
                <div className="form-group">
                  <label className="form-label">Grace (Days)</label>
                  <input type="number" min="1" className="form-input mono" value={editGraceDays} onChange={(e) => setEditGraceDays(Number(e.target.value))} />
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Assigned Business Type (Authority-Controlled — Zero Data Loss)</label>
                <select className="form-select" value={editBusinessType} onChange={(e) => setEditBusinessType(e.target.value)}>
                  <option value="">-- Keep Current Type --</option>
                  <option value="computer_laptop">Computer & Laptop Shops</option>
                  <option value="electronics_appliances">Electronic & Home Appliances</option>
                  <option value="electrical_sanitary">Electrical & Sanitary Supplies</option>
                  <option value="solar_inverter">Solar Solutions & Inverters</option>
                  <option value="grocery">Grocery & Supermarket</option>
                  <option value="restaurant">Restaurant & Cafe</option>
                  <option value="pharmacy">Pharmacy & Medical</option>
                  <option value="boutique">Boutique & Apparel</option>
                  <option value="general_retail">General Retail</option>
                </select>
                {editBusinessType === 'trade_electronics' && (
                  <div style={{ marginTop: '5px', fontSize: '11px', color: '#f59e0b' }}>
                    Legacy Electronic Store — pick one of the 4 independent types above to reassign cleanly without losing any store data.
                  </div>
                )}
              </div>

              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label className="form-label">Internal Notes</label>
                <input type="text" className="form-input" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setEditingLic(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={editSaving}>
                  {editSaving ? 'Saving...' : 'Save License Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deletingLic && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '460px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#ef4444', margin: 0, display: 'flex', alignItems: 'center', gap: '7px' }}>
                <Trash2 size={16} /> Delete Commercial License
              </h3>
              <button
                type="button"
                onClick={() => setDeletingLic(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              {deleteLicError && (
                <div style={{ marginBottom: '12px', padding: '8px 12px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '6px', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <AlertTriangle size={14} /> <span>{deleteLicError}</span>
                </div>
              )}
              <p style={{ fontSize: '13px', marginTop: 0 }}>
                Permanently delete license <code className="mono" style={{ fontWeight: 700 }}>{deletingLic.licenseKey}</code>? This will also release registered terminal seats and clear sync relay envelopes for this license.
              </p>

              {deletingLic.status === 'ACTIVE' && (
                <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.35)', marginBottom: '14px', fontSize: '12px' }}>
                  <div style={{ fontWeight: 700, color: '#f59e0b', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <AlertTriangle size={14} /> License is Currently ACTIVE
                  </div>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={confirmForceLic}
                      onChange={(e) => {
                        setConfirmForceLic(e.target.checked);
                        if (e.target.checked) setDeleteLicError(null);
                      }}
                      style={{ marginTop: '2px' }}
                    />
                    <span>Immediately revoke active license, release terminal seats, and delete permanently</span>
                  </label>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setDeletingLic(null)} disabled={deleteLicLoading}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={deleteLicLoading || (deletingLic.status === 'ACTIVE' && !confirmForceLic)}
                  onClick={executeDeleteLicense}
                >
                  {deleteLicLoading ? 'Deleting...' : deletingLic.status === 'ACTIVE' ? 'Revoke & Delete License' : 'Delete License'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

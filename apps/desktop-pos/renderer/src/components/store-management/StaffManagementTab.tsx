import React, { useState, useEffect } from 'react';
import { UserCheck, Plus, KeyRound, CheckCircle, X, Shield, AlertTriangle, Trash2 } from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { EntitlementService, resolveBusinessTypeFromFeatures, type CreatableRoleOption } from '../../services/entitlement.ts';

interface StaffManagementTabProps {
  currentUser?: any;
  licensePayload?: any;
}

export const StaffManagementTab: React.FC<StaffManagementTabProps> = ({ currentUser, licensePayload }) => {
  const [users, setUsers] = useState<any[]>([]);
  const [customRoles, setCustomRoles] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [showResetPinModal, setShowResetPinModal] = useState<any | null>(null);

  // Form State
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState('CASHIER');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Custom Role Form State
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');
  const [selectedPerms, setSelectedPerms] = useState<string[]>([]);
  const [isSubmittingRole, setIsSubmittingRole] = useState(false);

  // Get creatable roles tailored strictly to the business type (Managers cannot create ADMIN accounts)
  const isCurrentUserAdmin = currentUser?.role === 'ADMIN' || currentUser?.role === 'OWNER' || currentUser?.role === 'BRANCH_ADMIN';
  const creatableRoles: CreatableRoleOption[] = EntitlementService.getCreatableRoles(licensePayload).filter(
    (r) => isCurrentUserAdmin || r.role !== 'ADMIN'
  );
  const businessType = resolveBusinessTypeFromFeatures(licensePayload?.features, licensePayload?.business_type);
  const isTradeLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'trade_electronics');

  // Group built-in roles by group
  const roleGroups: Record<string, CreatableRoleOption[]> = {};
  for (const r of creatableRoles) {
    if (!roleGroups[r.group]) roleGroups[r.group] = [];
    roleGroups[r.group].push(r);
  }

  // Feature-gated permission options for custom roles
  const features = licensePayload?.features || [];
  const isRestaurant = features.includes('restaurant') || features.some((f: string) => f.startsWith('restaurant:'));
  const isPharmacy = features.includes('pharmacy') || features.some((f: string) => f.startsWith('pharmacy:'));

  const PERMISSION_GROUPS = [
    ...(isTradeLicensed
      ? [
          {
            title: 'Counter, Units, Repairs & Anti-Forgery',
            permissions: [
              { id: 'trade:draft_sales', label: 'Create Salesman Draft Sales from On-Display units' },
              { id: 'trade:invoicing', label: 'Finalize Cashier payments & issue signed A4 invoices' },
              { id: 'trade:verify_invoice', label: 'Verify signed paper invoice seals (QR / Barcode)' },
              { id: 'trade:repairs', label: 'Log customer repair intake & 3rd-party handovers' },
              { id: 'trade:stock_in', label: 'Record Stock-In (GRN) & unit barcode generation' },
              { id: 'trade:stock_out', label: 'Issue Stock-Out & site delivery challans' },
              { id: 'trade:whatsapp_reminders', label: 'Dispatch WhatsApp reminders & follow up defaulters' }
            ]
          }
        ]
      : [
          {
            title: 'POS & Billing',
            permissions: [
              { id: 'pos:checkout', label: 'Ring up sales & process payments' },
              { id: 'pos:apply_discount', label: 'Apply line item or order discounts' },
              { id: 'pos:process_refund', label: 'Process product refunds & returns' },
              { id: 'pos:reprint_receipt', label: 'Reprint past transaction slips' }
            ]
          }
        ]),
    ...(isRestaurant ? [{
      title: 'Restaurant Operations',
      permissions: [
        { id: 'restaurant:floor_tables', label: 'Access floor plan & view tables' },
        { id: 'restaurant:take_orders', label: 'Take customer table orders & KOT' },
        { id: 'restaurant:kds_view', label: 'View Kitchen Display Screen (KDS)' },
        { id: 'restaurant:prep_status', label: 'Update dish preparation timers' }
      ]
    }] : []),
    ...(isPharmacy ? [{
      title: 'Pharmacy Formulary',
      permissions: [
        { id: 'pharmacy:batch_check', label: 'Check batch expiry dates & formula' },
        { id: 'pharmacy:dispense_rx', label: 'Dispense prescription medications' }
      ]
    }] : []),
    {
      title: 'Inventory & Stock Control',
      permissions: [
        { id: 'inventory:view_stock', label: 'View real-time stock balances' },
        { id: 'inventory:adjust_stock', label: 'Record stock damage or adjustments' },
        { id: 'inventory:grn_restock', label: 'Receive vendor purchase shipments' }
      ]
    },
    {
      title: 'Customer Khata / Udhaar',
      permissions: [
        { id: 'customer:view_khata', label: 'View customer accounts receivable' },
        { id: 'customer:record_payment', label: 'Collect and record debt payments' }
      ]
    },
    {
      title: 'Shifts & Drawers',
      permissions: [
        { id: 'shift:open_close', label: 'Open and close cashier shifts' },
        { id: 'shift:cash_in_out', label: 'Record cash float and paid-outs' }
      ]
    }
  ];

  const loadUsers = async () => {
    setIsLoading(true);
    try {
      const list = await POSBridge.auth.getUsers();
      setUsers(list);
    } catch {
      // Handled
    } finally {
      setIsLoading(false);
    }
  };

  const loadRoles = async () => {
    try {
      const res = await POSBridge.roles.list();
      if (res?.customRoles) {
        setCustomRoles(res.customRoles);
      }
    } catch {
      // Handled
    }
  };

  useEffect(() => {
    const refreshStaff = () => {
      loadUsers();
      loadRoles();
    };
    refreshStaff();
    window.addEventListener('billmate:sync-replicated', refreshStaff);
    return () => window.removeEventListener('billmate:sync-replicated', refreshStaff);
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !username.trim() || !/^\d{4}$/.test(pin)) {
      setErrorMessage('Full name, username, and a 4-digit numeric PIN are required.');
      return;
    }

    try {
      const res = await POSBridge.auth.createUser({
        storeId: currentUser?.storeId || 'store_default',
        fullName: fullName.trim(),
        username: username.trim().toLowerCase(),
        role,
        pin,
        phone: phone.trim() || undefined,
        callerRole: currentUser?.role || 'ADMIN'
      });

      if (res.success) {
        setSuccessMessage(`Staff member "${fullName}" created successfully.`);
        setShowAddModal(false);
        setFullName('');
        setUsername('');
        setPin('');
        setPhone('');
        setRole(creatableRoles[0]?.role || 'CASHIER');
        setErrorMessage(null);
        loadUsers();
      } else {
        setErrorMessage(res.error || 'Failed to create staff member.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Error creating user.');
    }
  };

  const handleCreateCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoleName.trim()) {
      setErrorMessage('Role name is required.');
      return;
    }
    if (selectedPerms.length === 0) {
      setErrorMessage('Please select at least one permission for this custom role.');
      return;
    }
    setIsSubmittingRole(true);
    try {
      const res = await POSBridge.roles.create({
        storeId: currentUser?.storeId,
        name: newRoleName.trim(),
        description: newRoleDesc.trim(),
        permissions: selectedPerms
      });
      if (res.success) {
        setSuccessMessage(`Custom role "${newRoleName.trim()}" created successfully.`);
        setShowRoleModal(false);
        setNewRoleName('');
        setNewRoleDesc('');
        setSelectedPerms([]);
        loadRoles();
      } else {
        setErrorMessage(res.error || 'Failed to create role.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Error creating custom role.');
    } finally {
      setIsSubmittingRole(false);
    }
  };

  const handleResetPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showResetPinModal || !/^\d{4}$/.test(newPin)) {
      setErrorMessage('A 4-digit numeric PIN is required.');
      return;
    }

    try {
      const res = await POSBridge.auth.resetPin(showResetPinModal.id, newPin, currentUser?.role || 'ADMIN');
      if (res.success) {
        setSuccessMessage(`PIN for "${showResetPinModal.fullName}" was updated.`);
        setShowResetPinModal(null);
        setNewPin('');
        setErrorMessage(null);
      } else {
        setErrorMessage(res.error || 'Failed to reset PIN.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Error resetting PIN.');
    }
  };

  const handleDeleteUser = async (u: any) => {
    if (u.role === 'ADMIN' || u.role === 'OWNER') {
      alert('The primary Store Administrator account cannot be deleted.');
      return;
    }
    if (confirm(`Are you sure you want to delete staff account @${u.username} (${u.fullName})?`)) {
      try {
        const res = await POSBridge.auth.deleteUser(u.id, currentUser?.role || 'ADMIN');
        if (res?.success === false) {
          setErrorMessage(res.error || 'Failed to delete staff account.');
          return;
        }
        setSuccessMessage(`Staff member @${u.username} deleted.`);
        setTimeout(() => setSuccessMessage(null), 3000);
        loadUsers();
      } catch (err: any) {
        setErrorMessage(err.message || 'Failed to delete staff account.');
      }
    }
  };

  const togglePermission = (permId: string) => {
    if (selectedPerms.includes(permId)) {
      setSelectedPerms(selectedPerms.filter((p) => p !== permId));
    } else {
      setSelectedPerms([...selectedPerms, permId]);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Top Action Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <div>
          <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
            Staff Accounts & Access PINs
          </h3>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Roles Scoped to Business Vertical: <strong style={{ color: '#60a5fa', textTransform: 'capitalize' }}>{businessType.replace('_', ' ')}</strong>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setShowRoleModal(true);
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
          >
            <Shield size={14} />
            <span>+ Custom Role</span>
          </button>

          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setShowAddModal(true);
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
          >
            <Plus size={15} />
            <span>Add Staff Member</span>
          </button>
        </div>
      </div>

      {successMessage && (
        <div style={{
          backgroundColor: 'rgba(16, 185, 129, 0.12)',
          border: '1px solid rgba(16, 185, 129, 0.25)',
          borderRadius: '8px',
          padding: '10px 14px',
          color: '#10b981',
          fontSize: '12px',
          marginBottom: '14px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}>
          <CheckCircle size={15} />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Staff Table */}
      <div style={{ flex: 1, overflowY: 'auto', backgroundColor: 'var(--bg-card)', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
        <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>
              <th style={{ textAlign: 'left', padding: '12px 14px' }}>Full Name</th>
              <th style={{ textAlign: 'left', padding: '12px 14px' }}>Username</th>
              <th style={{ textAlign: 'center', padding: '12px 14px' }}>Role</th>
              <th style={{ textAlign: 'left', padding: '12px 14px' }}>Phone</th>
              <th style={{ textAlign: 'center', padding: '12px 14px' }}>Status</th>
              <th style={{ textAlign: 'center', padding: '12px 14px' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                  {isLoading ? 'Loading staff records...' : 'No staff accounts found for this license. Click "Add Staff Member" to create accounts.'}
                </td>
              </tr>
            ) : (
              users.map((u) => (
                <tr key={u.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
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
                        {u.fullName[0]}
                      </div>
                      <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{u.fullName}</div>
                    </div>
                  </td>

                  <td style={{ padding: '12px 14px' }} className="mono">
                    @{u.username}
                  </td>

                  <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                    <span className={`badge ${u.role === 'ADMIN' || u.role === 'OWNER' ? 'badge-danger' : 'badge-cyan'}`}>
                      {u.role}
                    </span>
                  </td>

                  <td style={{ padding: '12px 14px' }} className="mono">
                    {u.phone || '—'}
                  </td>

                  <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                    <span className="badge badge-completed">ACTIVE</span>
                  </td>

                  <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '6px' }}>
                      {(isCurrentUserAdmin || (u.role !== 'ADMIN' && u.role !== 'OWNER')) && (
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '4px 10px', fontSize: '11px' }}
                          onClick={() => {
                            setShowResetPinModal(u);
                            setNewPin('');
                            setErrorMessage(null);
                          }}
                          title="Reset PIN"
                        >
                          <KeyRound size={12} /> Reset PIN
                        </button>
                      )}
                      {u.role !== 'ADMIN' && u.role !== 'OWNER' && (
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{
                            padding: '4px 8px',
                            fontSize: '11px',
                            color: '#ef4444',
                            borderColor: 'rgba(239, 68, 68, 0.3)',
                            backgroundColor: 'rgba(239, 68, 68, 0.08)'
                          }}
                          onClick={() => handleDeleteUser(u)}
                          title="Delete Staff Member"
                        >
                          <Trash2 size={12} />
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

      {/* Add Staff Modal */}
      {showAddModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <UserCheck size={17} color="var(--accent-cyan)" />
                <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  Add Staff Member
                </h2>
              </div>
              <button onClick={() => setShowAddModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="modal-body">
              {errorMessage && (
                <div style={{
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  borderRadius: '6px',
                  padding: '10px 14px',
                  color: '#ef4444',
                  fontSize: '12px',
                  marginBottom: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <AlertTriangle size={15} />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Full Legal Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Tariq Mehmood"
                  className="form-input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  autoFocus
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Username *</label>
                  <input
                    type="text"
                    required
                    placeholder="tariq12"
                    className="form-input mono"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Staff Role *</label>
                  <select
                    className="form-select"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                  >
                    {Object.entries(roleGroups).map(([groupName, roles]) => (
                      <optgroup key={groupName} label={groupName}>
                        {roles.map((r) => (
                          <option key={r.role} value={r.role}>
                            {r.label} — {r.description}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                    {customRoles.length > 0 && (
                      <optgroup label="Custom Business Roles">
                        {customRoles.map((cr) => (
                          <option key={cr.id} value={cr.name}>
                            {cr.name} (Custom) — {cr.description || 'Custom defined role'}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Contact Phone</label>
                  <input
                    type="text"
                    placeholder="0300-1234567"
                    className="form-input mono"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">4-Digit PIN *</label>
                  <input
                    type="password"
                    maxLength={4}
                    required
                    placeholder="••••"
                    className="form-input mono"
                    style={{ textAlign: 'center', fontSize: '18px', letterSpacing: '0.2em' }}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                  />
                </div>
              </div>

              <div className="modal-footer" style={{ marginTop: '16px', padding: '0' }}>
                <button type="button" className="btn-secondary" onClick={() => setShowAddModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" style={{ padding: '8px 20px', fontWeight: 700 }}>
                  Create Account
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Custom Role Modal */}
      {showRoleModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '540px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Shield size={17} color="var(--accent-cyan)" />
                <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  Create Custom Staff Role
                </h2>
              </div>
              <button onClick={() => setShowRoleModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateCustomRole} className="modal-body">
              {errorMessage && (
                <div style={{
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  borderRadius: '6px',
                  padding: '10px 14px',
                  color: '#ef4444',
                  fontSize: '12px',
                  marginBottom: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <AlertTriangle size={15} />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Role Title *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Floor Supervisor, Barista, Assistant Cashier"
                  className="form-input"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="form-group">
                <label className="form-label">Description</label>
                <input
                  type="text"
                  placeholder="e.g. Assists with floor orders and shift drawer close"
                  className="form-input"
                  value={newRoleDesc}
                  onChange={(e) => setNewRoleDesc(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label" style={{ marginBottom: '8px', fontWeight: 700 }}>
                  Assigned Permissions (Gated for {businessType.toUpperCase().replace('_', ' ')})
                </label>
                <div style={{ maxHeight: '240px', overflowY: 'auto', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '10px 12px', backgroundColor: 'var(--bg-app)' }}>
                  {PERMISSION_GROUPS.map((group) => (
                    <div key={group.title} style={{ marginBottom: '12px' }}>
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, marginBottom: '6px' }}>
                        {group.title}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '6px' }}>
                        {group.permissions.map((p) => {
                          const isChecked = selectedPerms.includes(p.id);
                          return (
                            <label
                              key={p.id}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                fontSize: '12px',
                                cursor: 'pointer',
                                padding: '4px 6px',
                                borderRadius: '4px',
                                backgroundColor: isChecked ? 'rgba(59, 130, 246, 0.08)' : 'transparent'
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => togglePermission(p.id)}
                              />
                              <span style={{ color: isChecked ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
                                {p.label} <code style={{ fontSize: '10px', color: 'var(--text-muted)' }}>({p.id})</code>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="modal-footer" style={{ marginTop: '16px', padding: '0' }}>
                <button type="button" className="btn-secondary" onClick={() => setShowRoleModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={isSubmittingRole} style={{ padding: '8px 20px', fontWeight: 700 }}>
                  {isSubmittingRole ? 'Creating Role...' : 'Save Custom Role'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset PIN Modal */}
      {showResetPinModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '400px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <KeyRound size={17} color="var(--accent-cyan)" />
                <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  Reset PIN — {showResetPinModal.fullName}
                </h2>
              </div>
              <button onClick={() => setShowResetPinModal(null)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleResetPin} className="modal-body">
              {errorMessage && (
                <div style={{
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  borderRadius: '6px',
                  padding: '10px 14px',
                  color: '#ef4444',
                  fontSize: '12px',
                  marginBottom: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <AlertTriangle size={15} />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">New 4-Digit Security PIN *</label>
                <input
                  type="password"
                  maxLength={4}
                  required
                  placeholder="••••"
                  className="form-input mono"
                  style={{ textAlign: 'center', fontSize: '24px', letterSpacing: '0.2em', height: '50px' }}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="modal-footer" style={{ marginTop: '16px', padding: '0' }}>
                <button type="button" className="btn-secondary" onClick={() => setShowResetPinModal(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" style={{ padding: '8px 20px', fontWeight: 700 }}>
                  Update PIN
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

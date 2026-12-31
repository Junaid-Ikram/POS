import React, { useState } from 'react';
import {
  Store,
  User,
  KeyRound,
  CheckCircle,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Shield,
  Package
} from 'lucide-react';
import { POSBridge } from '../api/pos-bridge.ts';
import { FEATURE_DEFINITIONS, resolveBusinessTypeFromFeatures, type FeatureId } from '../services/entitlement.ts';
import { BillmateLogo } from './BillmateLogo.tsx';

interface StoreOnboardingWizardProps {
  licensePayload: any;
  onCompleted: (adminUser: any) => void;
}

export const StoreOnboardingWizard: React.FC<StoreOnboardingWizardProps> = ({
  licensePayload,
  onCompleted
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [shiftMode, setShiftMode] = useState<'DISABLED' | 'SINGLE_DAILY' | 'MULTIPLE_CASHIERS'>('DISABLED');

  // License-derived or user-specified values
  const [storeName, setStoreName] = useState(licensePayload?.business_name || '');
  const [customerName, setCustomerName] = useState(licensePayload?.customer_name || '');
  const [city, setCity] = useState(licensePayload?.city || '');
  const plan = licensePayload?.plan || '';
  const features: string[] = licensePayload?.features || [];

  // Admin Account
  const [adminFullName, setAdminFullName] = useState(customerName || 'Store Owner');
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminPin, setAdminPin] = useState('');
  const [adminPinConfirm, setAdminPinConfirm] = useState('');

  // Cashier / Sales Exec Account (Optional)
  const bTypeInitial = resolveBusinessTypeFromFeatures(features);
  const isTradeVertical = bTypeInitial === 'trade_electronics';
  const [tradeSubvertical, setTradeSubvertical] = useState<
    'SOLAR_SOLUTIONS' | 'ELECTRICAL_SANITARY' | 'ELECTRONICS_APPLIANCES' | 'COMPUTER_LAPTOP'
  >('SOLAR_SOLUTIONS');
  const [includeCashier, setIncludeCashier] = useState(false);
  const [cashierFullName, setCashierFullName] = useState('');
  const [cashierUsername, setCashierUsername] = useState(isTradeVertical ? 'sales1' : 'cashier1');
  const [cashierPin, setCashierPin] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleNextFromStep1 = (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeName.trim()) {
      setErrorMessage('Please provide a valid store / business name to proceed.');
      return;
    }
    setErrorMessage(null);
    setStep(2);
  };

  const handleNextFromStep2 = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminFullName.trim() || !adminUsername.trim()) {
      setErrorMessage('Please provide administrator name and username.');
      return;
    }
    if (!/^\d{4}$/.test(adminPin)) {
      setErrorMessage('Administrator PIN must be exactly 4 numeric digits (0-9).');
      return;
    }
    if (adminPin !== adminPinConfirm) {
      setErrorMessage('Administrator PIN confirmation does not match.');
      return;
    }
    setErrorMessage(null);
    setStep(3);
  };

  const handleFinishOnboarding = async () => {
    if (includeCashier) {
      if (!cashierFullName.trim() || !cashierUsername.trim()) {
        setErrorMessage('Please provide cashier name and username.');
        return;
      }
      if (!/^\d{4}$/.test(cashierPin)) {
        setErrorMessage('Cashier PIN must be exactly 4 numeric digits.');
        return;
      }
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const bType = resolveBusinessTypeFromFeatures(features);
      const verticalEnum =
        bType === 'pharmacy' ? 'PHARMACY' :
        bType === 'grocery' ? 'GROCERY' :
        bType === 'boutique' ? 'BOUTIQUE' :
        bType === 'restaurant' ? 'RESTAURANT' :
        bType === 'trade_electronics' ? 'TRADE_ELECTRONICS' :
        'GENERAL_RETAIL';

      const res = await POSBridge.onboarding.complete({
        storeId: licensePayload?.business_id,
        storeName: storeName,
        vertical: verticalEnum,
        city: city,
        shiftMode,
        adminFullName: adminFullName.trim(),
        adminUsername: adminUsername.trim().toLowerCase(),
        adminPin,
        cashierFullName: includeCashier ? cashierFullName.trim() : undefined,
        cashierUsername: includeCashier ? cashierUsername.trim().toLowerCase() : undefined,
        cashierPin: includeCashier ? cashierPin : undefined
      });

      if (res.success && res.adminUser) {
        if (bType === 'trade_electronics') {
          try {
            await POSBridge.trade.saveConfig(res.storeId || licensePayload?.business_id, {
              tradeSubvertical
            });
          } catch { /* ignore non-fatal subvertical preset error */ }
        }
        onCompleted(res.adminUser);
      } else {
        setErrorMessage(res.error || 'Failed to initialize store profile.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Onboarding error.');
    } finally {
      setIsLoading(false);
    }
  };

  /** Resolve feature labels from the license features array */
  const getFeatureLabel = (featureId: string): string => {
    const def = FEATURE_DEFINITIONS[featureId as FeatureId];
    return def ? def.name : featureId;
  };

  return (
    <div className="activation-wrapper" style={{ padding: '24px', overflowY: 'auto' }}>
      <div className="activation-card" style={{ maxWidth: '640px', textAlign: 'left' }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
          <BillmateLogo size={42} glow />
          <div>
            <h1 style={{ fontSize: '18px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
              Store Onboarding
            </h1>
            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              Step {step} of 3 — Configure your offline POS environment
            </span>
          </div>
        </div>

        {/* Progress Tracker */}
        <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>
          {[1, 2, 3].map((s) => (
            <div
              key={s}
              style={{
                flex: 1,
                height: '4px',
                borderRadius: '2px',
                backgroundColor: step >= s ? '#6366f1' : 'var(--border-subtle)'
              }}
            />
          ))}
        </div>

        {errorMessage && (
          <div style={{
            backgroundColor: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            borderRadius: '6px',
            padding: '10px 14px',
            color: '#ef4444',
            fontSize: '12px',
            marginBottom: '16px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <AlertTriangle size={15} />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* STEP 1: License Confirmation (Read-Only) */}
        {step === 1 && (
          <form onSubmit={handleNextFromStep1}>
            {/* License Info Card */}
            <div style={{
              padding: '16px',
              borderRadius: '10px',
              border: '1px solid rgba(99, 102, 241, 0.3)',
              backgroundColor: 'rgba(99, 102, 241, 0.06)',
              marginBottom: '16px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                <Shield size={16} color="#818cf8" />
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#818cf8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Licensed Business Profile
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
                    Store / Business Name
                  </div>
                  {licensePayload?.business_name ? (
                    <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)' }}>
                      {storeName}
                    </div>
                  ) : (
                    <input
                      type="text"
                      className="input"
                      value={storeName}
                      onChange={(e) => setStoreName(e.target.value)}
                      placeholder="e.g. My Retail Store"
                      style={{ fontSize: '13px', padding: '6px 10px', width: '100%' }}
                      required
                    />
                  )}
                </div>

                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
                    License Holder
                  </div>
                  {licensePayload?.customer_name ? (
                    <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)' }}>
                      {customerName}
                    </div>
                  ) : (
                    <input
                      type="text"
                      className="input"
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        if (!adminFullName || adminFullName === 'Store Owner') {
                          setAdminFullName(e.target.value);
                        }
                      }}
                      placeholder="e.g. Merchant Name"
                      style={{ fontSize: '13px', padding: '6px 10px', width: '100%' }}
                    />
                  )}
                </div>

                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
                    City
                  </div>
                  {licensePayload?.city ? (
                    <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }}>
                      {city}
                    </div>
                  ) : (
                    <input
                      type="text"
                      className="input"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="e.g. Lahore, Karachi"
                      style={{ fontSize: '13px', padding: '6px 10px', width: '100%' }}
                    />
                  )}
                </div>

                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '4px' }}>
                    Plan
                  </div>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: '#818cf8', textTransform: 'capitalize' }}>
                    {plan || 'Commercial'}
                  </div>
                </div>
              </div>
            </div>

            {/* Entitled Features */}
            <div style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                <Package size={14} color="var(--text-muted)" />
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Entitled Feature Modules ({features.length})
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {features.map((f: string) => (
                  <span
                    key={f}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '5px 10px',
                      borderRadius: '6px',
                      fontSize: '11px',
                      fontWeight: 600,
                      backgroundColor: 'var(--accent-soft)',
                      color: 'var(--accent-text)',
                      border: '1px solid var(--border-accent)'
                    }}
                  >
                    <CheckCircle size={11} />
                    {getFeatureLabel(f)}
                  </span>
                ))}
              </div>
            </div>

            <div style={{
              padding: '10px 14px',
              borderRadius: '6px',
              backgroundColor: 'rgba(34, 197, 94, 0.08)',
              border: '1px solid rgba(34, 197, 94, 0.2)',
              fontSize: '11px',
              color: '#4ade80',
              marginBottom: '16px'
            }}>
              <Sparkles size={13} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
              This configuration is set by your license provider. If any information is incorrect, contact them to reissue your license.
            </div>

            <div style={{ marginTop: '24px', display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn-primary" style={{ padding: '10px 24px', fontWeight: 700 }}>
                <span>Next: Setup Admin</span> <ArrowRight size={14} />
              </button>
            </div>
          </form>
        )}

        {/* STEP 2: Administrator Account Setup */}
        {step === 2 && (
          <form onSubmit={handleNextFromStep2}>
            <div className="form-group">
              <label className="form-label">Administrator Full Name *</label>
              <input
                type="text"
                required
                className="form-input"
                value={adminFullName}
                onChange={(e) => setAdminFullName(e.target.value)}
                autoFocus
              />
            </div>

            <div className="form-group">
              <label className="form-label">Admin Username *</label>
              <input
                type="text"
                required
                className="form-input mono"
                value={adminUsername}
                onChange={(e) => setAdminUsername(e.target.value)}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div className="form-group">
                <label className="form-label">4-Digit Security PIN *</label>
                <input
                  type="password"
                  maxLength={4}
                  required
                  placeholder="••••"
                  className="form-input mono"
                  style={{ textAlign: 'center', fontSize: '20px', letterSpacing: '0.2em' }}
                  value={adminPin}
                  onChange={(e) => setAdminPin(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Confirm PIN *</label>
                <input
                  type="password"
                  maxLength={4}
                  required
                  placeholder="••••"
                  className="form-input mono"
                  style={{ textAlign: 'center', fontSize: '20px', letterSpacing: '0.2em' }}
                  value={adminPinConfirm}
                  onChange={(e) => setAdminPinConfirm(e.target.value)}
                />
              </div>
            </div>

            <div style={{ marginTop: '24px', display: 'flex', justifyContent: 'space-between' }}>
              <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
                <ArrowLeft size={14} /> <span>Back</span>
              </button>
              <button type="submit" className="btn-primary" style={{ padding: '10px 24px', fontWeight: 700 }}>
                <span>Next: Shift Protocol</span> <ArrowRight size={14} />
              </button>
            </div>
          </form>
        )}

        {/* STEP 3: Shift Protocol & Optional Cashier / Sales Executive */}
        {step === 3 && (
          <div>
            {isTradeVertical && (
              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label className="form-label">Primary Shop / Dealership Specialization</label>
                <select
                  className="form-select"
                  value={tradeSubvertical}
                  onChange={(e) => setTradeSubvertical(e.target.value as any)}
                >
                  <option value="SOLAR_SOLUTIONS">Solar Solutions, Hybrid Inverters &amp; Batteries</option>
                  <option value="ELECTRICAL_SANITARY">Electrical Supplies, Cables &amp; Sanitary Fittings</option>
                  <option value="ELECTRONICS_APPLIANCES">Electronics &amp; Home Appliances (Installment / Cash)</option>
                  <option value="COMPUTER_LAPTOP">Computer, Laptop &amp; IT Hardware Shop</option>
                </select>
              </div>
            )}

            <div className="form-group">
              <label className="form-label">{isTradeVertical ? 'Operations & Shift Protocol' : 'Cash Drawer Shift Protocol'}</label>
              <select
                className="form-select"
                value={shiftMode}
                onChange={(e) => setShiftMode(e.target.value as any)}
              >
                <option value="DISABLED">
                  {isTradeVertical
                    ? 'Inventory-First & A4 Commercial Invoicing (No Mandatory Drawer Float)'
                    : 'Single-User / Direct POS Access (No Mandatory Float Count)'}
                </option>
                <option value="MULTIPLE_CASHIERS">Strict Per-Shift Operator Floating &amp; Reconciliation</option>
                <option value="SINGLE_DAILY">Daily Store Shift Protocol</option>
              </select>
            </div>

            <div style={{
              marginTop: '14px',
              padding: '12px 14px',
              borderRadius: '8px',
              border: '1px solid var(--border-subtle)',
              backgroundColor: 'var(--bg-surface-elevated)'
            }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: 700 }}>
                <input
                  type="checkbox"
                  checked={includeCashier}
                  onChange={(e) => setIncludeCashier(e.target.checked)}
                />
                <span>
                  {isTradeVertical
                    ? 'Also create first Sales & Invoicing Executive (SALES_EXEC) account now (optional)'
                    : 'Also create first Counter Cashier account now (optional)'}
                </span>
              </label>

              {includeCashier && (
                <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 0.8fr', gap: '10px', marginTop: '12px' }}>
                  <div>
                    <label className="form-label" style={{ fontSize: '11px' }}>Cashier Full Name *</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. Bilal Ahmed"
                      value={cashierFullName}
                      onChange={(e) => setCashierFullName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '11px' }}>Username *</label>
                    <input
                      type="text"
                      className="form-input mono"
                      value={cashierUsername}
                      onChange={(e) => setCashierUsername(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '11px' }}>4-Digit PIN *</label>
                    <input
                      type="password"
                      maxLength={4}
                      className="form-input mono"
                      placeholder="••••"
                      value={cashierPin}
                      onChange={(e) => setCashierPin(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>

            <div style={{ marginTop: '24px', display: 'flex', justifyContent: 'space-between' }}>
              <button type="button" className="btn-secondary" onClick={() => setStep(2)}>
                <ArrowLeft size={14} /> <span>Back</span>
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ padding: '10px 24px', fontWeight: 700 }}
                disabled={isLoading}
                onClick={handleFinishOnboarding}
              >
                <CheckCircle size={15} />
                <span>{isLoading ? 'Initializing Store...' : 'Complete Initialization'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useState, useEffect, useRef } from 'react';
import {
  Utensils,
  ShoppingCart,
  Shirt,
  Pill,
  Package,
  CheckCircle2,
  X,
  AlertTriangle,
  Copy,
  Check,
  MessageSquare,
  Download,
  Zap,
  Sliders,
  ChevronUp,
  ChevronDown,
  Cpu,
  Laptop,
  Tv,
  Wrench,
  Sun
} from 'lucide-react';
import { AuthorityApiClient } from '../api/authority-api.ts';
import { copyToClipboard } from '../utils/clipboard.ts';
import {
  BUSINESS_TYPE_DEFINITIONS,
  CORE_PLATFORM_FEATURES,
  OPTIONAL_ENTERPRISE_ADDONS,
  SELECTABLE_BUSINESS_TYPES,
  resolveFeaturesForBusinessType,
  type BusinessType
} from '../../../../../../packages/licensing-core/src/features/business-type-mapping.ts';

interface CreateLicenseModalProps {
  customers: any[];
  businesses: any[];
  initialCustomerId?: string;
  initialBusinessId?: string;
  onClose: () => void;
  onCreated: () => void;
}

const BUSINESS_TYPE_ICONS: Record<BusinessType, React.ReactNode> = {
  restaurant: <Utensils size={20} />,
  grocery: <ShoppingCart size={20} />,
  boutique: <Shirt size={20} />,
  pharmacy: <Pill size={20} />,
  computer_laptop: <Laptop size={20} />,
  electronics_appliances: <Tv size={20} />,
  electrical_sanitary: <Wrench size={20} />,
  solar_inverter: <Sun size={20} />,
  trade_electronics: <Cpu size={20} />,
  general_retail: <Package size={20} />
};

export const CreateLicenseModal: React.FC<CreateLicenseModalProps> = ({
  customers,
  businesses,
  initialCustomerId,
  initialBusinessId,
  onClose,
  onCreated
}) => {
  const [customerId, setCustomerId] = useState(initialCustomerId || customers[0]?.id || '');
  const [localBusinesses, setLocalBusinesses] = useState<any[]>(businesses);
  const [businessId, setBusinessId] = useState(initialBusinessId || businesses[0]?.id || '');
  const [businessType, setBusinessType] = useState<BusinessType>('grocery');
  const [optionalAddons, setOptionalAddons] = useState<string[]>([]);
  const [showAddonsDrawer, setShowAddonsDrawer] = useState(false);

  const [plan, setPlan] = useState<'starter' | 'standard' | 'professional' | 'enterprise'>('professional');
  const [billingCycle, setBillingCycle] = useState<'MONTHLY' | 'YEARLY' | 'LIFETIME'>('YEARLY');
  const [durationMonths, setDurationMonths] = useState(12);
  const [maxDevices, setMaxDevices] = useState(2);
  const [maxBranches, setMaxBranches] = useState(1);
  const [maxUsers, setMaxUsers] = useState(5);
  const [offlineGraceDays, setOfflineGraceDays] = useState(30);
  const [notes, setNotes] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [generatedResult, setGeneratedResult] = useState<any | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedArtifact, setCopiedArtifact] = useState(false);

  // Sync local businesses when props change
  useEffect(() => {
    setLocalBusinesses(businesses);
  }, [businesses]);

  // Inline Quick Add Customer
  const [showQuickCustomerModal, setShowQuickCustomerModal] = useState(false);
  const [quickCustName, setQuickCustName] = useState('');
  const [quickCustCity, setQuickCustCity] = useState('');
  const [quickCustPhone, setQuickCustPhone] = useState('');
  const [quickCustEmail, setQuickCustEmail] = useState('');
  const [quickCustLoading, setQuickCustLoading] = useState(false);
  const [quickCustError, setQuickCustError] = useState<string | null>(null);

  // Inline Quick Add Outlet
  const [showQuickOutletModal, setShowQuickOutletModal] = useState(false);
  const [quickOutletName, setQuickOutletName] = useState('');
  const [quickOutletVertical, setQuickOutletVertical] = useState('computer_laptop');
  const [quickOutletLoading, setQuickOutletLoading] = useState(false);
  const [quickOutletError, setQuickOutletError] = useState<string | null>(null);
  const lastAutoSyncedBusinessIdRef = useRef<string>('');

  useEffect(() => {
    if (initialCustomerId) {
      setCustomerId(initialCustomerId);
    } else if (customers.length > 0 && !customerId) {
      setCustomerId(customers[0].id);
    }
    if (initialBusinessId) {
      setBusinessId(initialBusinessId);
    } else if (businesses.length > 0 && !businessId) {
      setBusinessId(businesses[0].id);
    }
  }, [customers, businesses, initialCustomerId, initialBusinessId]);

  // Auto-detect business vertical ONLY when the selected outlet ID itself changes
  // (NEVER overwrite the admin's clicked businessType card when background 5s polling refreshes localBusinesses!)
  useEffect(() => {
    if (businessId && lastAutoSyncedBusinessIdRef.current !== businessId) {
      const selectedOutlet = localBusinesses.find((b) => b.id === businessId);
      if (selectedOutlet) {
        lastAutoSyncedBusinessIdRef.current = businessId;
        if (selectedOutlet.vertical) {
          const vert = selectedOutlet.vertical.toLowerCase() as BusinessType;
          if (BUSINESS_TYPE_DEFINITIONS[vert]) {
            setBusinessType(vert);
          }
        }
      }
    }
  }, [businessId, localBusinesses]);

  const handleCopyKey = async () => {
    if (generatedResult?.license?.licenseKey) {
      const ok = await copyToClipboard(generatedResult.license.licenseKey);
      if (ok) {
        setCopiedKey(true);
        setTimeout(() => setCopiedKey(false), 2500);
      }
    }
  };

  const handleCopyArtifact = async () => {
    if (generatedResult?.signedArtifact) {
      const ok = await copyToClipboard(JSON.stringify(generatedResult.signedArtifact, null, 2));
      if (ok) {
        setCopiedArtifact(true);
        setTimeout(() => setCopiedArtifact(false), 2500);
      }
    }
  };

  const handleDownloadArtifact = () => {
    if (generatedResult?.signedArtifact) {
      const blob = new Blob([JSON.stringify(generatedResult.signedArtifact, null, 2)], {
        type: 'application/json'
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${generatedResult.license.licenseKey}.billmate-license`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
  };

  const handleShareWhatsApp = () => {
    if (!generatedResult?.license) return;
    const lic = generatedResult.license;
    const cust = customers.find((c) => c.id === lic.customerId);
    const biz = businesses.find((b) => b.id === lic.businessId);
    const msg = `*Billmate POS Commercial License Activation*\n\n` +
      `*Customer:* ${cust?.name || 'Valued Merchant'}\n` +
      `*Business Outlet:* ${biz?.name || 'Main Branch'}\n` +
      `*Vertical:* ${BUSINESS_TYPE_DEFINITIONS[businessType]?.label || 'Retail'}\n` +
      `*Plan:* ${lic.plan.toUpperCase()} (${lic.billingCycle})\n` +
      `*Authorized Terminals (Seats):* ${lic.maxDevices}\n` +
      `*License Activation Key:*\n\`${lic.licenseKey}\`\n\n` +
      `*How to Activate:* Open Billmate POS on your counter till, paste the 16-character code, and click "Activate Terminal Seat".`;

    const url = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  };

  const handleCustomerChange = (newCustId: string) => {
    setCustomerId(newCustId);
    const matchingBiz = localBusinesses.filter((b) => b.customerId === newCustId);
    if (matchingBiz.length > 0) {
      setBusinessId(matchingBiz[0].id);
    }
  };

  const handleQuickAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickCustName.trim() || !quickCustCity.trim()) {
      setQuickCustError('Customer name and city are required.');
      return;
    }
    setQuickCustLoading(true);
    setQuickCustError(null);
    try {
      const newCust = await AuthorityApiClient.createCustomer({
        name: quickCustName.trim(),
        city: quickCustCity.trim(),
        phone: quickCustPhone.trim() || '+92 300 0000000',
        email: quickCustEmail.trim() || `${quickCustName.toLowerCase().replace(/\s+/g, '')}@billmate.pk`
      });

      const newBiz = await AuthorityApiClient.createBusiness({
        customerId: newCust.id,
        name: `${quickCustName.trim()} Store (Main Branch)`,
        vertical: quickOutletVertical
      });

      lastAutoSyncedBusinessIdRef.current = newBiz.id;
      setBusinessType(quickOutletVertical as BusinessType);
      setLocalBusinesses((prev) => [...prev, newBiz]);
      setCustomerId(newCust.id);
      setBusinessId(newBiz.id);
      setShowQuickCustomerModal(false);
      setQuickCustName('');
      setQuickCustCity('');
      setQuickCustPhone('');
      setQuickCustEmail('');
      onCreated();
    } catch (err: any) {
      setQuickCustError(err.message || 'Customer creation failed.');
    } finally {
      setQuickCustLoading(false);
    }
  };

  const handleQuickAddOutlet = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveCustomerId = customerId || customers[0]?.id;
    if (!effectiveCustomerId) {
      setQuickOutletError('Please select or register a merchant customer before adding an outlet.');
      return;
    }
    if (!quickOutletName.trim()) {
      setQuickOutletError('Please provide an outlet name.');
      return;
    }
    setQuickOutletLoading(true);
    setQuickOutletError(null);
    try {
      const newBiz = await AuthorityApiClient.createBusiness({
        customerId: effectiveCustomerId,
        name: quickOutletName.trim(),
        vertical: quickOutletVertical
      });
      lastAutoSyncedBusinessIdRef.current = newBiz.id;
      setBusinessType(quickOutletVertical as BusinessType);
      setCustomerId(effectiveCustomerId);
      setLocalBusinesses((prev) => {
        const exists = prev.some((b) => b.id === newBiz.id);
        return exists ? prev : [...prev, newBiz];
      });
      setBusinessId(newBiz.id);
      setShowQuickOutletModal(false);
      setQuickOutletName('');
      onCreated();
    } catch (err: any) {
      setQuickOutletError(err.message || 'Outlet creation failed.');
    } finally {
      setQuickOutletLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorText(null);
    try {
      const finalCustomerId = customerId || customers[0]?.id;
      const finalBusinessId = businessId || localBusinesses.find((b) => b.customerId === finalCustomerId)?.id || localBusinesses[0]?.id;

      if (!finalCustomerId) {
        setErrorText('Please select or add a merchant customer before issuing a license.');
        setIsSubmitting(false);
        return;
      }
      if (!finalBusinessId) {
        setErrorText('Please select or add a business outlet before issuing a license.');
        setIsSubmitting(false);
        return;
      }

      const expiresAt = new Date(Date.now() + durationMonths * 30 * 86400000).toISOString();
      const finalFeatures = resolveFeaturesForBusinessType(businessType, optionalAddons);

      const result = await AuthorityApiClient.createLicense({
        customerId: finalCustomerId,
        businessId: finalBusinessId,
        businessType,
        optionalAddons,
        plan,
        billingCycle,
        expiresAt,
        maxDevices,
        maxBranches,
        maxUsers,
        features: finalFeatures,
        offlineGraceDays,
        notes
      });

      setGeneratedResult(result);
      onCreated();
    } catch (err: any) {
      setErrorText(err.message || 'License creation failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeDef = BUSINESS_TYPE_DEFINITIONS[businessType] || BUSINESS_TYPE_DEFINITIONS.general_retail;

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '720px' }}>
        <div className="modal-header">
          <h2 style={{ fontSize: '16px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
            {generatedResult ? <><CheckCircle2 size={18} color="#10b981" /> Commercial License Created & Signed</> : 'Issue New Commercial License'}
          </h2>
          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
          >
            <X size={17} />
          </button>
        </div>

        {errorText && (
          <div style={{
            margin: '16px 20px 0 20px',
            padding: '10px 14px',
            backgroundColor: 'rgba(239, 68, 68, 0.15)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: '6px',
            color: '#ef4444',
            fontSize: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <AlertTriangle size={14} style={{ flexShrink: 0 }} />
            <span>{errorText}</span>
          </div>
        )}

        {generatedResult ? (
          <div className="modal-body">
            {/* Main Activation Key Box */}
            <div style={{
              backgroundColor: 'var(--bg-app)',
              border: '2px solid rgba(59, 130, 246, 0.4)',
              borderRadius: '10px',
              padding: '24px 20px',
              textAlign: 'center',
              marginBottom: '20px',
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)'
            }}>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '8px', letterSpacing: '0.05em' }}>
                Commercial Activation Code (Ed25519 Signed)
              </div>

              <div className="mono" style={{
                fontSize: '26px',
                fontWeight: 800,
                color: '#60a5fa',
                letterSpacing: '0.12em',
                marginBottom: '16px',
                userSelect: 'all'
              }}>
                {generatedResult.license.licenseKey}
              </div>

              <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{
                    padding: '8px 18px',
                    fontSize: '13px',
                    fontWeight: 700,
                    backgroundColor: copiedKey ? '#10b981' : undefined,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                  onClick={handleCopyKey}
                >
                  {copiedKey ? <><Check size={15} /> Copied to Clipboard!</> : <><Copy size={15} /> Copy Key</>}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{
                    padding: '8px 16px',
                    fontSize: '13px',
                    color: '#25D366',
                    borderColor: 'rgba(37, 211, 102, 0.4)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                  onClick={handleShareWhatsApp}
                >
                  <MessageSquare size={15} /> Share via WhatsApp
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '8px 16px', fontSize: '13px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  onClick={handleDownloadArtifact}
                >
                  <Download size={15} /> Download File
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '8px 16px', fontSize: '13px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  onClick={handleCopyArtifact}
                >
                  {copiedArtifact ? <><Check size={14} /> Copied JSON</> : 'Copy JSON'}
                </button>
              </div>
            </div>

            {/* License Metadata Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px', marginBottom: '16px' }}>
              <div style={{ padding: '10px 14px', backgroundColor: 'var(--bg-app)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Plan: </span>
                <span className="mono" style={{ fontWeight: 700, color: 'var(--text-primary)', textTransform: 'uppercase' }}>{generatedResult.license.plan}</span>
              </div>
              <div style={{ padding: '10px 14px', backgroundColor: 'var(--bg-app)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Seats: </span>
                <span className="mono" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{generatedResult.license.maxDevices} Devices</span>
              </div>
              <div style={{ padding: '10px 14px', backgroundColor: 'var(--bg-app)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Expires: </span>
                <span className="mono" style={{ fontSize: '12px', color: 'var(--text-primary)' }}>
                  {new Date(generatedResult.license.expiresAt).toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' })}
                </span>
              </div>
              <div style={{ padding: '10px 14px', backgroundColor: 'var(--bg-app)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Offline Grace: </span>
                <span className="mono" style={{ fontSize: '12px', color: '#10b981' }}>{generatedResult.license.offlineGraceDays} Days</span>
              </div>
            </div>

            {/* Entitled Features Summary */}
            <div style={{ padding: '12px', backgroundColor: 'var(--bg-app)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '6px' }}>
                Entitled Feature Modules ({generatedResult.license.features?.length || 0})
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {generatedResult.license.features?.map((f: string) => (
                  <span key={f} className="badge badge-feature">{f}</span>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="modal-body">
            {/* Customer & Business Dropdowns */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label className="form-label" style={{ margin: 0 }}>Customer</label>
                  <button
                    type="button"
                    style={{ background: 'none', border: 'none', color: '#60a5fa', fontSize: '11px', cursor: 'pointer', fontWeight: 600 }}
                    onClick={() => {
                      setQuickOutletVertical(businessType);
                      setShowQuickCustomerModal(true);
                    }}
                  >
                    + New Customer
                  </button>
                </div>
                <select className="form-select" value={customerId} onChange={(e) => handleCustomerChange(e.target.value)}>
                  {customers.length === 0 ? (
                    <option value="">-- No Customers Registered Yet --</option>
                  ) : (
                    customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.city})</option>
                    ))
                  )}
                </select>
              </div>

              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label className="form-label" style={{ margin: 0 }}>Business / Outlet</label>
                  <button
                    type="button"
                    style={{ background: 'none', border: 'none', color: '#60a5fa', fontSize: '11px', cursor: 'pointer', fontWeight: 600 }}
                    onClick={() => {
                      setQuickOutletVertical(businessType);
                      setShowQuickOutletModal(true);
                    }}
                  >
                    + New Outlet
                  </button>
                </div>
                <select className="form-select" value={businessId} onChange={(e) => setBusinessId(e.target.value)}>
                  {(() => {
                    const matched = localBusinesses.filter((b) => !customerId || b.customerId === customerId);
                    if (matched.length === 0) {
                      return <option value="">-- No Outlets Available (Click + New Outlet) --</option>;
                    }
                    return matched.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.vertical ? b.vertical.toUpperCase().replace('_', ' ') : 'RETAIL'})
                      </option>
                    ));
                  })()}
                </select>
              </div>
            </div>

            {/* Business Type Selector (Replacing manual feature checkboxes) */}
            <div className="form-group" style={{ marginBottom: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <label className="form-label" style={{ margin: 0, fontWeight: 700 }}>
                  Client Business Type
                </label>
                <span style={{ fontSize: '11px', color: '#10b981', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Zap size={12} /> Auto-Assigns Vertical Features
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                {SELECTABLE_BUSINESS_TYPES.map((typeKey) => {
                  const def = BUSINESS_TYPE_DEFINITIONS[typeKey];
                  const isSelected = businessType === typeKey;

                  return (
                    <button
                      key={typeKey}
                      type="button"
                      onClick={() => setBusinessType(typeKey)}
                      style={{
                        padding: '10px 6px',
                        borderRadius: '8px',
                        border: isSelected ? '2px solid #3b82f6' : '1px solid var(--border-subtle)',
                        backgroundColor: isSelected ? 'rgba(59, 130, 246, 0.14)' : 'var(--bg-app)',
                        color: isSelected ? '#60a5fa' : 'var(--text-primary)',
                        cursor: 'pointer',
                        textAlign: 'center',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '4px',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      <span style={{ fontSize: '20px' }}>{BUSINESS_TYPE_ICONS[typeKey]}</span>
                      <span style={{ fontSize: '11px', fontWeight: isSelected ? 700 : 600, lineHeight: 1.2 }}>
                        {def.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Entitled Features Auto-Assigned Preview */}
            <div style={{
              backgroundColor: 'var(--bg-app)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '8px',
              padding: '12px 14px',
              marginBottom: '14px'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Auto-Assigned Entitled Modules ({6 + CORE_PLATFORM_FEATURES.length})
                </span>
                <span style={{ fontSize: '11px', color: '#60a5fa', fontWeight: 600 }}>
                  {activeDef.subtitle}
                </span>
              </div>

              {/* 6 Vertical Features */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', marginBottom: '10px' }}>
                {activeDef.verticalFeatures.map((vf) => (
                  <div
                    key={vf.id}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '8px',
                      padding: '6px 8px',
                      borderRadius: '6px',
                      backgroundColor: 'rgba(59, 130, 246, 0.06)',
                      border: '1px solid rgba(59, 130, 246, 0.16)'
                    }}
                  >
                    <Check size={13} color="#10b981" style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div>
                      <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-primary)' }}>{vf.label}</div>
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)', lineHeight: 1.2 }}>{vf.description}</div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Core Platform Features */}
              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', marginRight: '4px' }}>
                  Core Engines:
                </span>
                {CORE_PLATFORM_FEATURES.map((core) => (
                  <span
                    key={core.id}
                    style={{
                      fontSize: '10px',
                      padding: '2px 8px',
                      borderRadius: '12px',
                      backgroundColor: 'rgba(16, 185, 129, 0.1)',
                      color: '#10b981',
                      border: '1px solid rgba(16, 185, 129, 0.25)',
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px'
                    }}
                  >
                    <Check size={11} /> {core.label}
                  </span>
                ))}
              </div>
            </div>

            {/* Optional Enterprise Add-ons Accordion Drawer */}
            <div style={{
              marginBottom: '14px',
              border: '1px solid var(--border-subtle)',
              borderRadius: '8px',
              overflow: 'hidden'
            }}>
              <button
                type="button"
                onClick={() => setShowAddonsDrawer(!showAddonsDrawer)}
                style={{
                  width: '100%',
                  padding: '9px 14px',
                  backgroundColor: 'var(--bg-app)',
                  border: 'none',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  cursor: 'pointer',
                  color: 'var(--text-primary)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <Sliders size={13} /> Optional Enterprise Add-ons
                  </span>
                  {optionalAddons.length > 0 && (
                    <span style={{
                      fontSize: '10px',
                      backgroundColor: '#3b82f6',
                      color: '#fff',
                      padding: '1px 6px',
                      borderRadius: '10px',
                      fontWeight: 700
                    }}>
                      {optionalAddons.length} enabled
                    </span>
                  )}
                </div>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  {showAddonsDrawer ? <><ChevronUp size={13} /> Hide Add-ons</> : <><ChevronDown size={13} /> Add-ons (FBR, Multi-Branch, Purchasing)</>}
                </span>
              </button>

              {showAddonsDrawer && (
                <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: '8px', backgroundColor: 'var(--bg-card)' }}>
                  {OPTIONAL_ENTERPRISE_ADDONS.map((addon) => {
                    const isChecked = optionalAddons.includes(addon.id);
                    return (
                      <label
                        key={addon.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                          cursor: 'pointer',
                          padding: '6px 8px',
                          borderRadius: '6px',
                          backgroundColor: isChecked ? 'rgba(59, 130, 246, 0.08)' : 'transparent'
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {
                            if (isChecked) {
                              setOptionalAddons(optionalAddons.filter((id) => id !== addon.id));
                            } else {
                              setOptionalAddons([...optionalAddons, addon.id]);
                            }
                          }}
                        />
                        <div>
                          <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-primary)' }}>{addon.label}</div>
                          <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{addon.description}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Plan, Billing Cycle, Duration */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '14px', marginBottom: '14px' }}>
              <div className="form-group">
                <label className="form-label">Tier / Plan</label>
                <select className="form-select" value={plan} onChange={(e) => setPlan(e.target.value as any)}>
                  <option value="starter">Starter (1 Till)</option>
                  <option value="standard">Standard (2 Tills)</option>
                  <option value="professional">Professional (5 Tills)</option>
                  <option value="enterprise">Enterprise (Unlimited)</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Billing Cycle</label>
                <select className="form-select" value={billingCycle} onChange={(e) => setBillingCycle(e.target.value as any)}>
                  <option value="MONTHLY">Monthly</option>
                  <option value="YEARLY">Yearly (Annual)</option>
                  <option value="LIFETIME">Lifetime Perpetual</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Duration</label>
                <select className="form-select" value={durationMonths} onChange={(e) => setDurationMonths(Number(e.target.value))}>
                  <option value="1">1 Month</option>
                  <option value="3">3 Months</option>
                  <option value="6">6 Months</option>
                  <option value="12">12 Months (1 Year)</option>
                  <option value="24">24 Months (2 Years)</option>
                  <option value="36">36 Months (3 Years)</option>
                </select>
              </div>
            </div>

            {/* Max Devices, Branches, Users, Offline Grace */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '14px', marginBottom: '14px' }}>
              <div className="form-group">
                <label className="form-label">Max Devices</label>
                <input
                  type="number"
                  min="1"
                  className="form-input mono"
                  value={maxDevices}
                  onChange={(e) => setMaxDevices(Number(e.target.value))}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Max Branches</label>
                <input
                  type="number"
                  min="1"
                  className="form-input mono"
                  value={maxBranches}
                  onChange={(e) => setMaxBranches(Number(e.target.value))}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Max Users</label>
                <input
                  type="number"
                  min="1"
                  className="form-input mono"
                  value={maxUsers}
                  onChange={(e) => setMaxUsers(Number(e.target.value))}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Offline Grace (d)</label>
                <input
                  type="number"
                  min="0"
                  className="form-input mono"
                  value={offlineGraceDays}
                  onChange={(e) => setOfflineGraceDays(Number(e.target.value))}
                />
              </div>
            </div>

            {/* Internal Notes / Invoice # */}
            <div className="form-group">
              <label className="form-label">Internal Notes / Invoice #</label>
              <input
                type="text"
                placeholder="e.g. Paid cash via JazzCash / Invoice #INV-2026-88"
                className="form-input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </form>
        )}

        <div className="modal-footer">
          {generatedResult ? (
            <button className="btn btn-primary" onClick={onClose}>
              Done & Close
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={isSubmitting}
                onClick={handleSubmit}
              >
                {isSubmitting ? 'Signing License...' : 'Sign & Generate Activation Key'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Quick Add Customer Modal */}
      {showQuickCustomerModal && (
        <div className="modal-overlay" style={{ zIndex: 1100 }}>
          <div className="modal-content" style={{ maxWidth: '420px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0 }}>Quick Register Customer</h3>
              <button
                onClick={() => setShowQuickCustomerModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleQuickAddCustomer} className="modal-body">
              {quickCustError && (
                <div style={{ marginBottom: '10px', padding: '8px 12px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '6px', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <AlertTriangle size={13} /> <span>{quickCustError}</span>
                </div>
              )}
              <div className="form-group" style={{ marginBottom: '10px' }}>
                <label className="form-label">Customer / Owner Name *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Hassan Shafiq"
                  value={quickCustName}
                  onChange={(e) => setQuickCustName(e.target.value)}
                  required
                />
              </div>
              <div className="form-group" style={{ marginBottom: '10px' }}>
                <label className="form-label">City *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. Islamabad"
                  value={quickCustCity}
                  onChange={(e) => setQuickCustCity(e.target.value)}
                  required
                />
              </div>
              <div className="form-group" style={{ marginBottom: '10px' }}>
                <label className="form-label">WhatsApp / Phone</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. +92 300 1234567"
                  value={quickCustPhone}
                  onChange={(e) => setQuickCustPhone(e.target.value)}
                />
              </div>
              <div className="form-group" style={{ marginBottom: '10px' }}>
                <label className="form-label">Business Type *</label>
                <select
                  className="form-select"
                  value={quickOutletVertical}
                  onChange={(e) => setQuickOutletVertical(e.target.value)}
                >
                  <option value="computer_laptop">Computer & Laptop Shops</option>
                  <option value="electronics_appliances">Electronic & Home Appliances</option>
                  <option value="electrical_sanitary">Electrical & Sanitary Supplies</option>
                  <option value="solar_inverter">Solar Solutions & Inverters</option>
                  <option value="grocery">Grocery & Supermarket</option>
                  <option value="restaurant">Restaurant & Cafe</option>
                  <option value="pharmacy">Pharmacy</option>
                  <option value="boutique">Boutique</option>
                  <option value="general_retail">General Retail</option>
                </select>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowQuickCustomerModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={quickCustLoading}>
                  {quickCustLoading ? 'Saving...' : 'Add Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Add Outlet Modal */}
      {showQuickOutletModal && (
        <div className="modal-overlay" style={{ zIndex: 1100 }}>
          <div className="modal-content" style={{ maxWidth: '420px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0 }}>Quick Add Outlet</h3>
              <button
                onClick={() => setShowQuickOutletModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleQuickAddOutlet} className="modal-body">
              {quickOutletError && (
                <div style={{ marginBottom: '10px', padding: '8px 12px', backgroundColor: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '6px', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <AlertTriangle size={13} /> <span>{quickOutletError}</span>
                </div>
              )}
              <div className="form-group" style={{ marginBottom: '10px' }}>
                <label className="form-label">Outlet / Branch Name *</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="e.g. HasMart Supermarket (Main)"
                  value={quickOutletName}
                  onChange={(e) => setQuickOutletName(e.target.value)}
                  required
                />
              </div>
              <div className="form-group" style={{ marginBottom: '10px' }}>
                <label className="form-label">Vertical</label>
                <select
                  className="form-select"
                  value={quickOutletVertical}
                  onChange={(e) => setQuickOutletVertical(e.target.value)}
                >
                  <option value="grocery">Grocery & Supermarket</option>
                  <option value="restaurant">Restaurant & Cafe</option>
                  <option value="pharmacy">Pharmacy</option>
                  <option value="boutique">Boutique</option>
                  <option value="computer_laptop">Computer & Laptop Shops</option>
                  <option value="electronics_appliances">Electronic & Home Appliances</option>
                  <option value="electrical_sanitary">Electrical & Sanitary Supplies</option>
                  <option value="solar_inverter">Solar Solutions & Inverters</option>
                  <option value="general_retail">General Retail</option>
                </select>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowQuickOutletModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={quickOutletLoading}>
                  {quickOutletLoading ? 'Saving...' : 'Add Outlet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

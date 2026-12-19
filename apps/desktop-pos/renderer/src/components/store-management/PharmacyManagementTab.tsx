import React, { useState, useEffect } from 'react';
import {
  Pill,
  AlertTriangle,
  Layers,
  ShieldAlert,
  Search,
  Plus,
  Calendar,
  CheckCircle2,
  XCircle,
  FileText,
  Building2,
  Clock,
  Filter,
  Barcode,
  Scan,
  Lock,
  X,
  Zap,
  Package,
  Printer,
  Trash2
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import { generateValidEan13Barcode } from '../../../../../../packages/domain/src/barcode-svg.ts';
import { BarcodeStickerPrintModal, type StickerProductInput } from './BarcodeStickerPrintModal.tsx';

interface FormularyVariantDraft {
  key: string;
  dosageForm: string;
  strength: string;
  packSize: string;
  batchNumber: string;
  expiryDate: string;
  costPriceRupees: number;
  sellingPriceRupees: number;
  currentStock: number;
  barcode: string;
}

export const PharmacyManagementTab: React.FC<{ user?: any; storeId?: string }> = ({ user, storeId }) => {
  const activeStoreId = storeId || user?.storeId;
  const [activeSubTab, setActiveSubTab] = useState<'FORMULARY' | 'BATCHES' | 'EXPIRY' | 'RECALLS'>('FORMULARY');
  const [medicines, setMedicines] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterPrescriptionOnly, setFilterPrescriptionOnly] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showRecallModal, setShowRecallModal] = useState<any | null>(null);
  const [recallReason, setRecallReason] = useState('Manufacturer / DRAP Batch Recall Notice');

  // Form State for New Medicine
  const [name, setName] = useState('');
  const [urduName, setUrduName] = useState('');
  const [genericName, setGenericName] = useState('');
  const [strength, setStrength] = useState('');
  const [dosageForm, setDosageForm] = useState('Tablet');
  const [packSize, setPackSize] = useState('20 Tablets');
  const [manufacturer, setManufacturer] = useState('GSK Pakistan');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [requiresPrescription, setRequiresPrescription] = useState(false);
  const [isControlled, setIsControlled] = useState(false);
  const [costPriceRupees, setCostPriceRupees] = useState<number>(100);
  const [sellingPriceRupees, setSellingPriceRupees] = useState<number>(140);
  const [initialBatchNumber, setInitialBatchNumber] = useState('');
  const [initialExpiryDate, setInitialExpiryDate] = useState('');
  const [initialQty, setInitialQty] = useState<number>(50);
  const [useMultiVariants, setUseMultiVariants] = useState<boolean>(false);
  const [variantDrafts, setVariantDrafts] = useState<FormularyVariantDraft[]>([]);
  const [stickerModalProducts, setStickerModalProducts] = useState<StickerProductInput[] | null>(null);
  const [storeDisplayName, setStoreDisplayName] = useState<string>('');

  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [prods, bts, st] = await Promise.all([
        POSBridge.products.listAll({ storeId: activeStoreId, search: searchQuery }),
        POSBridge.inventory.getBatches({ storeId: activeStoreId }),
        POSBridge.settings.get(activeStoreId).catch(() => null)
      ]);
      if (st?.name) setStoreDisplayName(st.name);
      // Filter products that belong strictly to pharmacy / medicine formulary
      const pharmacyOnly = (prods || []).filter((p: any) =>
        (p.categoryName || '').toLowerCase().includes('pharmacy') ||
        (p.categoryName || '').toLowerCase().includes('medicine') ||
        p.isControlledMedicine ||
        p.requiresPrescription ||
        p.hasBatches ||
        (p.batches && p.batches.length > 0) ||
        (p.sku || '').toUpperCase().startsWith('PANADOL') ||
        (p.sku || '').toUpperCase().startsWith('AMOX') ||
        (p.sku || '').toUpperCase().startsWith('MED-')
      );
      setMedicines(pharmacyOnly);
      setBatches(bts || []);
    } catch {
      // Handled
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    window.addEventListener('billmate:sync-replicated', loadData);
    return () => window.removeEventListener('billmate:sync-replicated', loadData);
  }, [activeSubTab, searchQuery, activeStoreId]);

  const buildDefaultFormularyVariant = (preset?: Partial<FormularyVariantDraft>, idx: number = 1): FormularyVariantDraft => {
    const exp = new Date();
    exp.setMonth(exp.getMonth() + 24);
    return {
      key: `fvar_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${idx}`,
      dosageForm: preset?.dosageForm || 'Tablets',
      strength: preset?.strength || '500mg',
      packSize: preset?.packSize || '20 Tablets',
      batchNumber: preset?.batchNumber || `LOT-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`,
      expiryDate: preset?.expiryDate || exp.toISOString().split('T')[0],
      costPriceRupees: preset?.costPriceRupees ?? (costPriceRupees || 100),
      sellingPriceRupees: preset?.sellingPriceRupees ?? (sellingPriceRupees || 140),
      currentStock: preset?.currentStock ?? 30,
      barcode: preset?.barcode || generateValidEan13Barcode('8964')
    };
  };

  const handleOpenRegisterMedicine = () => {
    const exp = new Date();
    exp.setMonth(exp.getMonth() + 24);
    const expStr = exp.toISOString().split('T')[0];
    setName('');
    setUrduName('');
    setGenericName('');
    setStrength('500mg');
    setDosageForm('Tablets');
    setPackSize('20 Tablets');
    setSku('');
    setBarcode(generateValidEan13Barcode('8964'));
    setInitialBatchNumber(`LOT-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`);
    setInitialExpiryDate(expStr);
    setInitialQty(50);
    setUseMultiVariants(false);
    setVariantDrafts([
      buildDefaultFormularyVariant({ dosageForm: 'Tablets', strength: '500mg', packSize: '20 Tablets', expiryDate: expStr }, 1),
      buildDefaultFormularyVariant({ dosageForm: 'Syrup', strength: '120mg/5ml', packSize: '60ml', expiryDate: expStr }, 2)
    ]);
    setShowAddModal(true);
  };

  const handleCreateMedicine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setMessage({ type: 'error', text: 'Please fill in the Medicine / Brand Name.' });
      return;
    }

    try {
      const generatedSku = sku.trim() || `MED-${name.replace(/\s+/g, '-').toUpperCase().slice(0, 8)}-${Date.now().toString().slice(-4)}`;
      const generatedBarcode = barcode.trim() || generateValidEan13Barcode('8964');

      if (useMultiVariants) {
        if (variantDrafts.length === 0) {
          setMessage({ type: 'error', text: 'Add at least one medicine strength/form variant.' });
          return;
        }
        for (let i = 0; i < variantDrafts.length; i++) {
          if (!variantDrafts[i].strength.trim() || !variantDrafts[i].expiryDate.trim()) {
            setMessage({ type: 'error', text: `Variant #${i + 1}: Strength (mg/ml) and Expiry Date are required.` });
            return;
          }
        }
        const builtVars = variantDrafts.map((v, i) => {
          const cleanForm = v.dosageForm.trim() || 'Tablets';
          const cleanStrength = v.strength.trim();
          const cleanPack = v.packSize.trim();
          const label = [cleanStrength, cleanForm, cleanPack ? `(${cleanPack})` : ''].filter(Boolean).join(' ');
          const vUnit =
            cleanForm.toLowerCase().includes('syrup') ||
            cleanForm.toLowerCase().includes('suspension') ||
            cleanForm.toLowerCase().includes('drop')
              ? 'BOTTLE'
              : 'BOX';
          return {
            sku: `${generatedSku}-${cleanStrength.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}-${i + 1}`,
            barcode: v.barcode.trim() || generateValidEan13Barcode('8964'),
            variantName: label,
            dosageForm: cleanForm,
            strength: cleanStrength,
            packSize: cleanPack || undefined,
            unit: vUnit,
            batchNumber: v.batchNumber.trim() || `LOT-${generatedSku}-${i + 1}`,
            expiryDate: v.expiryDate.trim().slice(0, 10),
            costPriceCents: Money.toCents(v.costPriceRupees || 0),
            sellingPriceCents: Money.toCents(v.sellingPriceRupees || 0),
            initialStock: Math.max(0, Number(v.currentStock) || 0),
            currentStock: Math.max(0, Number(v.currentStock) || 0)
          };
        });
        const totalStock = builtVars.reduce((s, v) => s + v.initialStock, 0);
        const fullDesc = `${genericName ? `Generic: ${genericName} | ` : ''}Variants: ${builtVars.map((v) => v.variantName).join(', ')} | Mfg: ${manufacturer}`;

        await POSBridge.products.create({
          storeId: activeStoreId,
          name: name.trim(),
          urduName: urduName.trim() || undefined,
          categoryName: 'Pharmacy',
          description: fullDesc,
          sku: generatedSku,
          barcode: generatedBarcode,
          unit: 'BOX' as any,
          costPriceCents: builtVars[0].costPriceCents,
          sellingPriceCents: builtVars[0].sellingPriceCents,
          initialStock: totalStock,
          isControlledMedicine: isControlled,
          requiresPrescription: requiresPrescription,
          hasVariants: true,
          variants: builtVars as any,
          hasBatches: true
        } as any);
      } else {
        if (costPriceRupees <= 0 || sellingPriceRupees <= 0) {
          setMessage({ type: 'error', text: 'Please enter valid purchase cost and retail selling price.' });
          return;
        }
        if (!initialExpiryDate.trim()) {
          setMessage({ type: 'error', text: 'Please enter an Expiry Date for this medicine batch.' });
          return;
        }
        const fullDesc = `${genericName ? `Generic: ${genericName} | ` : ''}Strength: ${strength || 'N/A'} | Form: ${dosageForm} | Pack: ${packSize} | Mfg: ${manufacturer}`;
        const isLiquid =
          dosageForm.toUpperCase().includes('SYRUP') ||
          dosageForm.toUpperCase().includes('SUSPENSION') ||
          dosageForm.toUpperCase().includes('DROP');

        await POSBridge.products.create({
          storeId: activeStoreId,
          name: name.trim(),
          urduName: urduName.trim() || undefined,
          categoryName: 'Pharmacy',
          description: fullDesc,
          sku: generatedSku,
          barcode: generatedBarcode,
          unit: (isLiquid ? 'BOTTLE' : 'BOX') as any,
          costPriceCents: Money.toCents(costPriceRupees),
          sellingPriceCents: Money.toCents(sellingPriceRupees),
          initialStock: initialQty > 0 ? initialQty : 0,
          isControlledMedicine: isControlled,
          requiresPrescription: requiresPrescription,
          hasBatches: true,
          batches: [
            {
              batchNumber: initialBatchNumber.trim() || `LOT-${generatedSku}`,
              expiryDate: initialExpiryDate.trim().slice(0, 10),
              quantity: Math.max(initialQty, 1),
              costPriceCents: Money.toCents(costPriceRupees)
            }
          ]
        } as any);
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('billmate:products-updated'));
      }
      setMessage({ type: 'success', text: `Medicine "${name}" registered in Drug Formulary.` });
      setShowAddModal(false);
      loadData();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to create medicine.' });
    }
  };

  const handleToggleRecall = async (batch: any) => {
    try {
      const newStatus = !batch.isRecalled;
      await POSBridge.inventory.setBatchRecallStatus(batch.id, newStatus, recallReason);
      setMessage({
        type: 'success',
        text: `Batch ${batch.batchNumber} has been ${newStatus ? 'QUARANTINED & RECALLED' : 'RESTORED'}.`
      });
      setShowRecallModal(null);
      loadData();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to update batch recall status.' });
    }
  };

  const expiredBatches = batches.filter((b) => b.status === 'EXPIRED');
  const expiringSoonBatches = batches.filter((b) => b.status === 'EXPIRING_SOON');
  const healthyBatches = batches.filter((b) => b.status === 'HEALTHY' && !b.isRecalled);
  const recalledBatches = batches.filter((b) => b.isRecalled);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '16px' }}>
      {/* Top Pharmacy Sub-Tab Navigation */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          {[
            { id: 'FORMULARY', label: 'Drug Formulary Master', icon: <Pill size={14} /> },
            { id: 'BATCHES', label: `Batches & FEFO (${batches.length})`, icon: <Layers size={14} /> },
            { id: 'EXPIRY', label: `Expiry Monitor (${expiredBatches.length + expiringSoonBatches.length})`, icon: <Clock size={14} /> },
            { id: 'RECALLS', label: `Batch Recalls (${recalledBatches.length})`, icon: <ShieldAlert size={14} /> }
          ].map((tab) => {
            const isActive = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={isActive ? 'btn-primary' : 'btn-secondary'}
                style={{ padding: '8px 16px', fontSize: '12px' }}
                onClick={() => setActiveSubTab(tab.id as any)}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="btn-primary"
          onClick={handleOpenRegisterMedicine}
          style={{ padding: '8px 16px', fontSize: '12px' }}
        >
          <Plus size={14} />
          <span>Register New Medicine</span>
        </button>
      </div>

      {message && (
        <div style={{
          padding: '10px 14px',
          borderRadius: '8px',
          backgroundColor: message.type === 'success' ? 'rgba(34, 197, 94, 0.12)' : 'rgba(239, 68, 68, 0.12)',
          border: `1px solid ${message.type === 'success' ? 'rgba(34, 197, 94, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
          color: message.type === 'success' ? '#22c55e' : '#ef4444',
          fontSize: '12px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <span>{message.text}</span>
          <button onClick={() => setMessage(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}><X size={14} /></button>
        </div>
      )}

      {/* 1. Drug Formulary Master */}
      {activeSubTab === 'FORMULARY' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, gap: '12px', overflow: 'hidden' }}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <Search size={15} style={{ position: 'absolute', left: '12px', top: '10px', color: 'var(--text-muted)' }} />
              <input
                type="text"
                placeholder="Search by brand name, generic ingredient, strength, or barcode..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="input"
                style={{ width: '100%', paddingLeft: '34px', paddingRight: '12px', height: '36px', fontSize: '13px' }}
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={filterPrescriptionOnly}
                onChange={(e) => setFilterPrescriptionOnly(e.target.checked)}
              />
              <span>Prescription Only (Rx)</span>
            </label>
          </div>

          <div style={{ flex: 1, backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', overflowY: 'auto' }}>
            <table className="cart-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '10px 14px' }}>MEDICINE / BRAND</th>
                  <th style={{ textAlign: 'left', padding: '10px 14px' }}>DETAILS & FORMULARY</th>
                  <th style={{ textAlign: 'center', padding: '10px 14px' }}>CONTROL / Rx</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px' }}>PURCHASE COST</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px' }}>RETAIL PRICE</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px' }}>STOCK</th>
                  <th style={{ textAlign: 'right', padding: '10px 14px' }}>LABELS</th>
                </tr>
              </thead>
              <tbody>
                {medicines
                  .filter((m) => !filterPrescriptionOnly || m.requiresPrescription || m.isControlledMedicine)
                  .map((med) => (
                    <tr key={med.id}>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '13px' }}>{med.name}</div>
                        {med.urduName && <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{med.urduName}</div>}
                        <div className="mono" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>SKU: {med.sku}</div>
                      </td>
                      <td style={{ padding: '10px 14px', fontSize: '11px', color: 'var(--text-secondary)' }}>
                        <div>{med.description || 'Standard Medicine'}</div>
                        {Array.isArray(med.variants) && med.variants.length > 0 && (
                          <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '4px' }}>
                            {med.variants.map((v: any) => (
                              <span
                                key={v.id}
                                className="mono"
                                style={{
                                  fontSize: '10px',
                                  padding: '1px 6px',
                                  borderRadius: '4px',
                                  backgroundColor: v.expiryStatus === 'EXPIRED' ? 'rgba(239, 68, 68, 0.14)' : 'var(--bg-surface-elevated)',
                                  color: v.expiryStatus === 'EXPIRED' ? '#ef4444' : 'var(--text-primary)',
                                  border: '1px solid var(--border-subtle)',
                                  fontWeight: 700
                                }}
                              >
                                {v.variantName} ({v.currentStock ?? 0}){v.expiryDate ? ` • Exp ${String(v.expiryDate).slice(0, 10)}` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                        {med.requiresPrescription || med.isControlledMedicine ? (
                          <span style={{
                            padding: '3px 8px',
                            borderRadius: '4px',
                            backgroundColor: 'rgba(239, 68, 68, 0.15)',
                            color: '#ef4444',
                            fontWeight: 700,
                            fontSize: '10px',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}>
                            {med.isControlledMedicine ? <><Lock size={10} /> CONTROLLED</> : <><FileText size={10} /> Rx REQUIRED</>}
                          </span>
                        ) : (
                          <span style={{
                            padding: '3px 8px',
                            borderRadius: '4px',
                            backgroundColor: 'rgba(34, 197, 94, 0.15)',
                            color: '#22c55e',
                            fontWeight: 600,
                            fontSize: '10px'
                          }}>
                            OTC (GENERAL)
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 600 }} className="mono">
                        {Money.formatPKR(med.costPriceCents)}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, color: 'var(--accent-primary)' }} className="mono">
                        {Money.formatPKR(med.sellingPriceCents)}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                        <span style={{
                          fontWeight: 700,
                          color: (med.currentStock || 0) <= 10 ? '#ef4444' : 'var(--text-primary)'
                        }}>
                          {med.currentStock || 0} {med.unit || 'units'}
                        </span>
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '4px 10px', fontSize: '11px' }}
                          onClick={() => setStickerModalProducts([med])}
                        >
                          <Printer size={12} />
                          <span>Sticker</span>
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. Batches & FEFO */}
      {activeSubTab === 'BATCHES' && (
        <div style={{ flex: 1, backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', overflowY: 'auto' }}>
          <table className="cart-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: '10px 14px' }}>MEDICINE NAME</th>
                <th style={{ textAlign: 'left', padding: '10px 14px' }}>BATCH #</th>
                <th style={{ textAlign: 'left', padding: '10px 14px' }}>EXPIRY DATE</th>
                <th style={{ textAlign: 'center', padding: '10px 14px' }}>STATUS</th>
                <th style={{ textAlign: 'right', padding: '10px 14px' }}>UNIT COST</th>
                <th style={{ textAlign: 'right', padding: '10px 14px' }}>REMAINING QTY</th>
                <th style={{ textAlign: 'right', padding: '10px 14px' }}>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {batches.map((batch) => (
                <tr key={batch.id} style={{ opacity: batch.isRecalled ? 0.6 : 1 }}>
                  <td style={{ padding: '10px 14px', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {batch.productName}
                  </td>
                  <td style={{ padding: '10px 14px' }} className="mono">
                    <span style={{ backgroundColor: 'var(--bg-surface)', padding: '2px 6px', borderRadius: '4px', border: '1px solid var(--border-subtle)' }}>
                      {batch.batchNumber}
                    </span>
                  </td>
                  <td style={{ padding: '10px 14px' }}>
                    <div style={{ fontWeight: 600 }}>{batch.expiryDate}</div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                      {batch.daysUntilExpiry > 0 ? `${batch.daysUntilExpiry} days remaining` : 'Expired'}
                    </div>
                  </td>
                  <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                    {batch.isRecalled ? (
                      <span style={{ backgroundColor: 'rgba(239, 68, 68, 0.2)', color: '#ef4444', padding: '2px 8px', borderRadius: '4px', fontWeight: 800, fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <ShieldAlert size={11} /> RECALLED
                      </span>
                    ) : batch.status === 'EXPIRED' ? (
                      <span style={{ backgroundColor: 'rgba(239, 68, 68, 0.15)', color: '#ef4444', padding: '2px 8px', borderRadius: '4px', fontWeight: 700, fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <XCircle size={11} /> EXPIRED (BLOCKED)
                      </span>
                    ) : batch.status === 'EXPIRING_SOON' ? (
                      <span style={{ backgroundColor: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', padding: '2px 8px', borderRadius: '4px', fontWeight: 700, fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <AlertTriangle size={11} /> EXPIRING SOON
                      </span>
                    ) : (
                      <span style={{ backgroundColor: 'rgba(34, 197, 94, 0.15)', color: '#22c55e', padding: '2px 8px', borderRadius: '4px', fontWeight: 600, fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <CheckCircle2 size={11} /> HEALTHY (FEFO)
                      </span>
                    )}
                  </td>
                  <td style={{ padding: '10px 14px', textAlign: 'right' }} className="mono">
                    {Money.formatPKR(batch.costPriceCents)}
                  </td>
                  <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700 }}>
                    {batch.remainingQty} units
                  </td>
                  <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setShowRecallModal(batch)}
                      style={{ padding: '4px 10px', fontSize: '11px' }}
                    >
                      {batch.isRecalled ? 'Unquarantine' : 'Quarantine / Recall'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 3. Expiry Monitor Dashboard */}
      {activeSubTab === 'EXPIRY' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', overflowY: 'auto' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '14px' }}>
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '10px', padding: '16px' }}>
              <div style={{ fontSize: '11px', color: '#ef4444', fontWeight: 700, textTransform: 'uppercase', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <XCircle size={13} /> Expired Batches (Gated)
              </div>
              <div className="mono" style={{ fontSize: '26px', fontWeight: 800, color: '#ef4444' }}>
                {expiredBatches.length} Batches
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Strictly prohibited from POS sale checkout.
              </div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid rgba(245, 158, 11, 0.3)', borderRadius: '10px', padding: '16px' }}>
              <div style={{ fontSize: '11px', color: '#f59e0b', fontWeight: 700, textTransform: 'uppercase', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <AlertTriangle size={13} /> Expiring Within 90 Days
              </div>
              <div className="mono" style={{ fontSize: '26px', fontWeight: 800, color: '#f59e0b' }}>
                {expiringSoonBatches.length} Batches
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Prioritized via FEFO automatic depletion.
              </div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid rgba(34, 197, 94, 0.3)', borderRadius: '10px', padding: '16px' }}>
              <div style={{ fontSize: '11px', color: '#22c55e', fontWeight: 700, textTransform: 'uppercase', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <CheckCircle2 size={13} /> Healthy Shelf Stock
              </div>
              <div className="mono" style={{ fontSize: '26px', fontWeight: 800, color: '#22c55e' }}>
                {healthyBatches.length} Batches
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Safe shelf-life beyond 90 days.
              </div>
            </div>
          </div>

          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '16px' }}>
            <h4 style={{ margin: '0 0 12px 0', fontSize: '13px', fontWeight: 700, color: 'var(--text-primary)' }}>
              Critical Expiry Action List
            </h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {[...expiredBatches, ...expiringSoonBatches].map((b) => (
                <div key={b.id} style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 14px',
                  backgroundColor: 'var(--bg-surface)',
                  borderRadius: '8px',
                  border: `1px solid ${b.status === 'EXPIRED' ? 'rgba(239, 68, 68, 0.3)' : 'rgba(245, 158, 11, 0.3)'}`
                }}>
                  <div>
                    <div style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '13px' }}>{b.productName}</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      Batch: <span className="mono" style={{ color: 'var(--text-primary)' }}>{b.batchNumber}</span> | Expiry: <span style={{ fontWeight: 600 }}>{b.expiryDate}</span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 700, color: b.status === 'EXPIRED' ? '#ef4444' : '#f59e0b' }}>
                        {b.remainingQty} units
                      </div>
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                        {b.status === 'EXPIRED' ? 'Expired' : `${b.daysUntilExpiry} days left`}
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setShowRecallModal(b)}
                      style={{ padding: '6px 12px', fontSize: '11px' }}
                    >
                      Quarantine / Return
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 4. Recalls & Quarantine */}
      {activeSubTab === 'RECALLS' && (
        <div style={{ flex: 1, backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '16px', overflowY: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
            <ShieldAlert size={20} color="#ef4444" />
            <div>
              <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)' }}>
                Quarantined & Recalled Drug Batches
              </h4>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                Batches locked from sale across all registers following manufacturer or DRAP safety alerts.
              </span>
            </div>
          </div>

          {recalledBatches.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)', fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              <CheckCircle2 size={16} color="#22c55e" />
              <span>No active batch recalls. All pharmacy inventory batches are in good standing.</span>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {recalledBatches.map((b) => (
                <div key={b.id} style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '12px 16px',
                  backgroundColor: 'rgba(239, 68, 68, 0.08)',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  borderRadius: '8px'
                }}>
                  <div>
                    <div style={{ fontWeight: 800, color: '#ef4444', fontSize: '14px' }}>{b.productName}</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      Batch: <strong className="mono">{b.batchNumber}</strong> | Expiry: {b.expiryDate}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 800, color: '#ef4444' }}>{b.remainingQty} Quarantined Units</div>
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Sale Prohibited</div>
                    </div>

                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => handleToggleRecall(b)}
                      style={{ padding: '6px 12px', fontSize: '11px' }}
                    >
                      Release Quarantine
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Add New Medicine Modal */}
      {showAddModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: useMultiVariants ? '840px' : '600px', width: '94vw', maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Pill size={17} color="var(--accent-indigo)" /> Register New Medicine in Formulary
              </h3>
              <button onClick={() => setShowAddModal(false)} className="btn-close"><X size={16} /></button>
            </div>

            <form onSubmit={handleCreateMedicine} style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '12px' }}>
                <div>
                  <label className="form-label">Medicine / Brand Name *</label>
                  <input
                    type="text"
                    className="input"
                    placeholder="e.g. Panadol 500mg Tablets"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    autoFocus
                  />
                </div>
                <div>
                  <label className="form-label">Urdu / Local Name</label>
                  <input
                    type="text"
                    className="input"
                    placeholder="e.g. پیناڈول ۵۰۰ م گ"
                    value={urduName}
                    onChange={(e) => setUrduName(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '12px' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <label className="form-label" style={{ margin: 0 }}>Pack Barcode / GTIN (Scan Box) *</label>
                    <button
                      type="button"
                      onClick={() => setBarcode(generateValidEan13Barcode('8964'))}
                      style={{ background: 'none', border: 'none', color: '#60a5fa', fontSize: '11px', fontWeight: 600, cursor: 'pointer', padding: 0, display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    >
                      <Zap size={11} /> Auto-Generate
                    </button>
                  </div>
                  <div style={{ position: 'relative' }}>
                    <Barcode size={15} color="var(--accent-indigo)" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                    <input
                      type="text"
                      className="input mono"
                      style={{ paddingLeft: '32px' }}
                      placeholder="Point barcode scanner gun or enter code..."
                      value={barcode}
                      onChange={(e) => setBarcode(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <label className="form-label">SKU / Item Code</label>
                  <input
                    type="text"
                    className="input mono"
                    placeholder="e.g. MED-PANADOL-500"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '10px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)' }}>
                    Multiple Strengths / Dosage Forms (mg, ml, Tablets, Syrups, Injections)
                  </div>
                  <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                    Register multiple mg strengths or syrup/tablet forms under one medicine with per-variant expiry dates.
                  </div>
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--accent-indigo)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={useMultiVariants}
                    onChange={(e) => setUseMultiVariants(e.target.checked)}
                  />
                  <span>Multi-Variant Medicine</span>
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: useMultiVariants ? '1.3fr 1fr' : '1.2fr 1fr', gap: '12px' }}>
                <div>
                  <label className="form-label">Generic / Active Ingredient *</label>
                  <input
                    type="text"
                    className="input"
                    placeholder="e.g. Amoxicillin / Paracetamol"
                    value={genericName}
                    onChange={(e) => setGenericName(e.target.value)}
                  />
                </div>
                {useMultiVariants ? (
                  <div>
                    <label className="form-label">Manufacturer</label>
                    <input
                      type="text"
                      className="input"
                      placeholder="e.g. GSK Pakistan"
                      value={manufacturer}
                      onChange={(e) => setManufacturer(e.target.value)}
                    />
                  </div>
                ) : (
                  <div>
                    <label className="form-label">Strength</label>
                    <input
                      type="text"
                      className="input"
                      placeholder="e.g. 500mg, 250mg/5ml"
                      value={strength}
                      onChange={(e) => setStrength(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {!useMultiVariants && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.2fr', gap: '12px' }}>
                  <div>
                    <label className="form-label">Dosage Form</label>
                    <select className="input" value={dosageForm} onChange={(e) => setDosageForm(e.target.value)}>
                      <option value="Tablets">Tablets</option>
                      <option value="Capsules">Capsules</option>
                      <option value="Syrup">Syrup</option>
                      <option value="Suspension">Suspension</option>
                      <option value="Injection">Injection</option>
                      <option value="Ointment">Cream / Ointment</option>
                      <option value="Drops">Eye/Ear Drops</option>
                      <option value="Inhaler">Inhaler</option>
                      <option value="Sachet">Sachet</option>
                    </select>
                  </div>
                  <div>
                    <label className="form-label">Pack Size</label>
                    <input
                      type="text"
                      className="input"
                      placeholder="e.g. 20 Tablets, 100ml"
                      value={packSize}
                      onChange={(e) => setPackSize(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="form-label">Manufacturer</label>
                    <input
                      type="text"
                      className="input"
                      placeholder="e.g. GSK Pakistan"
                      value={manufacturer}
                      onChange={(e) => setManufacturer(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: '20px', padding: '10px 14px', backgroundColor: 'var(--bg-surface)', borderRadius: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '12px' }}>
                  <input
                    type="checkbox"
                    checked={requiresPrescription}
                    onChange={(e) => setRequiresPrescription(e.target.checked)}
                  />
                  <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Prescription Required (Rx)</span>
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '12px' }}>
                  <input
                    type="checkbox"
                    checked={isControlled}
                    onChange={(e) => setIsControlled(e.target.checked)}
                  />
                  <span style={{ fontWeight: 600, color: '#ef4444' }}>Controlled Substance / Narcotic</span>
                </label>
              </div>

              {!useMultiVariants ? (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <label className="form-label">Purchase Unit Cost (PKR) *</label>
                      <input
                        type="number"
                        step="0.01"
                        className="input"
                        value={costPriceRupees}
                        onChange={(e) => setCostPriceRupees(parseFloat(e.target.value) || 0)}
                        required
                      />
                    </div>
                    <div>
                      <label className="form-label">Retail Selling Price (PKR) *</label>
                      <input
                        type="number"
                        step="0.01"
                        className="input"
                        value={sellingPriceRupees}
                        onChange={(e) => setSellingPriceRupees(parseFloat(e.target.value) || 0)}
                        required
                      />
                    </div>
                  </div>

                  {/* Initial Batch */}
                  <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px' }}>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Package size={14} color="var(--accent-indigo)" /> Opening Batch &amp; Expiry *
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1.2fr 1fr', gap: '10px' }}>
                      <div>
                        <label className="form-label">Batch # *</label>
                        <input
                          type="text"
                          required
                          className="input mono"
                          placeholder="e.g. B-9021"
                          value={initialBatchNumber}
                          onChange={(e) => setInitialBatchNumber(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="form-label">Expiry Date *</label>
                        <input
                          type="date"
                          required
                          className="input"
                          value={initialExpiryDate}
                          onChange={(e) => setInitialExpiryDate(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="form-label">Quantity *</label>
                        <input
                          type="number"
                          required
                          min="0"
                          className="input"
                          value={initialQty}
                          onChange={(e) => setInitialQty(parseInt(e.target.value) || 0)}
                        />
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div style={{ padding: '12px', borderRadius: '10px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 800, color: 'var(--text-primary)' }}>
                      Medicine Strengths, Forms &amp; Batch Expiries ({variantDrafts.length})
                    </span>
                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                      {[
                        { label: '+ 250mg Tab', dosageForm: 'Tablets', strength: '250mg', packSize: '20 Tabs' },
                        { label: '+ 500mg Tab', dosageForm: 'Tablets', strength: '500mg', packSize: '20 Tabs' },
                        { label: '+ 120mg/5ml Syrup', dosageForm: 'Syrup', strength: '120mg/5ml', packSize: '60ml' },
                        { label: '+ 500mg Inj', dosageForm: 'Injection', strength: '500mg', packSize: '1 Vial' }
                      ].map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '3px 8px', fontSize: '10.5px', fontWeight: 700 }}
                          onClick={() => setVariantDrafts((prev) => [...prev, buildDefaultFormularyVariant(p, prev.length + 1)])}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="table-container" style={{ overflowX: 'auto' }}>
                    <table className="data-table" style={{ fontSize: '11.5px' }}>
                      <thead>
                        <tr>
                          <th>Form</th>
                          <th>Strength *</th>
                          <th>Pack</th>
                          <th>Batch #</th>
                          <th>Expiry *</th>
                          <th>Cost</th>
                          <th>Price *</th>
                          <th>Stock</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {variantDrafts.map((vd) => (
                          <tr key={vd.key}>
                            <td>
                              <select
                                className="input"
                                style={{ minWidth: '100px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                value={vd.dosageForm}
                                onChange={(e) =>
                                  setVariantDrafts((prev) => prev.map((x) => (x.key === vd.key ? { ...x, dosageForm: e.target.value } : x)))
                                }
                              >
                                <option value="Tablets">Tablets</option>
                                <option value="Capsules">Capsules</option>
                                <option value="Syrup">Syrup</option>
                                <option value="Suspension">Suspension</option>
                                <option value="Injection">Injection</option>
                                <option value="Drops">Drops</option>
                                <option value="Ointment">Ointment</option>
                                <option value="Sachet">Sachet</option>
                              </select>
                            </td>
                            <td>
                              <input
                                type="text"
                                required
                                className="input"
                                style={{ width: '94px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                value={vd.strength}
                                onChange={(e) =>
                                  setVariantDrafts((prev) => prev.map((x) => (x.key === vd.key ? { ...x, strength: e.target.value } : x)))
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                className="input"
                                style={{ width: '74px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                value={vd.packSize}
                                onChange={(e) =>
                                  setVariantDrafts((prev) => prev.map((x) => (x.key === vd.key ? { ...x, packSize: e.target.value } : x)))
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                className="input mono"
                                style={{ width: '88px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                value={vd.batchNumber}
                                onChange={(e) =>
                                  setVariantDrafts((prev) => prev.map((x) => (x.key === vd.key ? { ...x, batchNumber: e.target.value } : x)))
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="date"
                                required
                                className="input mono"
                                style={{ minWidth: '122px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                value={vd.expiryDate}
                                onChange={(e) =>
                                  setVariantDrafts((prev) => prev.map((x) => (x.key === vd.key ? { ...x, expiryDate: e.target.value } : x)))
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                className="input mono"
                                style={{ width: '70px', height: '30px', fontSize: '11px', padding: '2px 6px' }}
                                value={vd.costPriceRupees}
                                onChange={(e) =>
                                  setVariantDrafts((prev) => prev.map((x) => (x.key === vd.key ? { ...x, costPriceRupees: Number(e.target.value) } : x)))
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                required
                                className="input mono"
                                style={{ width: '72px', height: '30px', fontSize: '11px', fontWeight: 700, padding: '2px 6px' }}
                                value={vd.sellingPriceRupees}
                                onChange={(e) =>
                                  setVariantDrafts((prev) => prev.map((x) => (x.key === vd.key ? { ...x, sellingPriceRupees: Number(e.target.value) } : x)))
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                className="input mono"
                                style={{ width: '62px', height: '30px', fontSize: '11px', fontWeight: 700, padding: '2px 6px' }}
                                value={vd.currentStock}
                                onChange={(e) =>
                                  setVariantDrafts((prev) => prev.map((x) => (x.key === vd.key ? { ...x, currentStock: Number(e.target.value) } : x)))
                                }
                              />
                            </td>
                            <td>
                              {variantDrafts.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setVariantDrafts((prev) => prev.filter((x) => x.key !== vd.key))}
                                  style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '4px' }}
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                <button type="button" className="btn-secondary" onClick={() => setShowAddModal(false)} style={{ flex: 1 }}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" style={{ flex: 2 }}>
                  Save to Drug Formulary
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quarantine / Recall Confirmation Modal */}
      {showRecallModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '440px' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#ef4444', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldAlert size={16} />
                <span>{showRecallModal.isRecalled ? 'Release Quarantine' : 'Quarantine & Recall Batch'}</span>
              </h3>
              <button onClick={() => setShowRecallModal(null)} className="btn-close"><X size={16} /></button>
            </div>

            <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                {showRecallModal.isRecalled ? (
                  <span>Are you sure you want to release quarantine for batch <strong>{showRecallModal.batchNumber}</strong>? It will become available for FEFO sales.</span>
                ) : (
                  <span>Quarantining will <strong>immediately block</strong> batch <strong>{showRecallModal.batchNumber}</strong> ({showRecallModal.remainingQty} units) from being sold across all POS counters.</span>
                )}
              </div>

              {!showRecallModal.isRecalled && (
                <div>
                  <label className="form-label">Reason / Recall Reference</label>
                  <input
                    type="text"
                    className="input"
                    value={recallReason}
                    onChange={(e) => setRecallReason(e.target.value)}
                  />
                </div>
              )}

              <div style={{ display: 'flex', gap: '10px', marginTop: '8px' }}>
                <button type="button" className="btn-secondary" onClick={() => setShowRecallModal(null)} style={{ flex: 1 }}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={showRecallModal.isRecalled ? 'btn-primary' : 'btn-danger'}
                  onClick={() => handleToggleRecall(showRecallModal)}
                  style={{ flex: 2 }}
                >
                  {showRecallModal.isRecalled ? 'Confirm Release' : 'Quarantine Batch'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <BarcodeStickerPrintModal
        isOpen={Boolean(stickerModalProducts && stickerModalProducts.length > 0)}
        products={stickerModalProducts || []}
        storeId={activeStoreId}
        storeName={storeDisplayName}
        onClose={() => setStickerModalProducts(null)}
        onProductBarcodeUpdated={() => loadData()}
      />
    </div>
  );
};

import React, { useState, useEffect } from 'react';
import {
  X,
  Pill,
  Plus,
  Minus,
  Barcode,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ShieldAlert,
  FileText,
  Lock,
  Layers
} from 'lucide-react';
import { Money } from '../../../../../packages/domain/src/money.ts';

interface PharmacyVariantModalProps {
  product: any;
  onClose: () => void;
  onAddToCart: (product: any, variant: any, quantity: number) => void;
}

function resolveVariantExpiryStatus(variant: any): {
  isExpiredOrRecalled: boolean;
  label: string;
  tone: 'danger' | 'warning' | 'success' | 'neutral';
} {
  if (variant?.isRecalled) {
    return { isExpiredOrRecalled: true, label: 'RECALLED — BLOCKED', tone: 'danger' };
  }
  const expStr = String(variant?.expiryDate || '').trim();
  if (!expStr) {
    return { isExpiredOrRecalled: false, label: 'No Expiry Set', tone: 'neutral' };
  }
  const nowLocal = new Date();
  const todayYmd = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
  const cleanExp = expStr.slice(0, 10);
  if (variant?.expiryStatus === 'EXPIRED' || cleanExp <= todayYmd) {
    return { isExpiredOrRecalled: true, label: `EXPIRED (${cleanExp})`, tone: 'danger' };
  }
  const daysLeft =
    typeof variant?.daysUntilExpiry === 'number'
      ? variant.daysUntilExpiry
      : Math.round((new Date(cleanExp).getTime() - new Date(todayYmd).getTime()) / 86400000);

  if (daysLeft <= 7) {
    return { isExpiredOrRecalled: false, label: `Exp in ${daysLeft}d (${cleanExp})`, tone: 'danger' };
  }
  if (daysLeft <= 30) {
    return { isExpiredOrRecalled: false, label: `Exp in ${daysLeft}d (${cleanExp})`, tone: 'warning' };
  }
  return { isExpiredOrRecalled: false, label: `Exp: ${cleanExp}`, tone: 'success' };
}

export const PharmacyVariantModal: React.FC<PharmacyVariantModalProps> = ({
  product,
  onClose,
  onAddToCart
}) => {
  const variants: any[] = Array.isArray(product?.variants) ? product.variants : [];

  const firstDispenseable =
    variants.find((v) => {
      const stock = Math.max(0, Number(v.currentStock || 0));
      const exp = resolveVariantExpiryStatus(v);
      return stock > 0 && !exp.isExpiredOrRecalled;
    }) || variants[0];

  const [selectedVariantId, setSelectedVariantId] = useState<string>(firstDispenseable?.id || '');
  const [quantity, setQuantity] = useState<number>(1);

  const selectedVariant = variants.find((v) => v.id === selectedVariantId) || variants[0] || null;
  const selectedStock = selectedVariant ? Math.max(0, Number(selectedVariant.currentStock || 0)) : 0;
  const selectedExpiry = selectedVariant
    ? resolveVariantExpiryStatus(selectedVariant)
    : { isExpiredOrRecalled: true, label: 'Unavailable', tone: 'danger' as const };
  const canDispenseSelected = Boolean(selectedVariant) && selectedStock > 0 && !selectedExpiry.isExpiredOrRecalled;
  const unitPriceCents = selectedVariant?.sellingPriceCents ?? product?.sellingPriceCents ?? 0;

  useEffect(() => {
    if (canDispenseSelected && quantity > selectedStock) {
      setQuantity(selectedStock);
    } else if (quantity < 1) {
      setQuantity(1);
    }
  }, [selectedVariantId, selectedStock, canDispenseSelected]);

  const handleDispense = () => {
    if (!selectedVariant || !canDispenseSelected) return;
    onAddToCart(product, selectedVariant, Math.min(quantity, selectedStock));
    onClose();
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 1200, padding: '20px' }}>
      <div
        className="modal-content"
        style={{
          maxWidth: '760px',
          width: 'min(95vw, 760px)',
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-strong)',
          boxShadow: 'var(--shadow-card)',
          borderRadius: '16px',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '88vh'
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '10px',
                backgroundColor: 'var(--accent-soft)',
                border: '1px solid var(--border-accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent-indigo)'
              }}
            >
              <Pill size={19} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 800, color: 'var(--text-primary)' }}>
                  {product.name}
                </h3>
                {product.isControlledMedicine ? (
                  <span
                    style={{
                      padding: '2px 7px',
                      borderRadius: '4px',
                      backgroundColor: 'rgba(239, 68, 68, 0.14)',
                      color: 'var(--accent-rose)',
                      border: '1px solid rgba(239, 68, 68, 0.35)',
                      fontSize: '10px',
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px'
                    }}
                  >
                    <Lock size={10} /> CONTROLLED
                  </span>
                ) : product.requiresPrescription ? (
                  <span
                    style={{
                      padding: '2px 7px',
                      borderRadius: '4px',
                      backgroundColor: 'rgba(239, 68, 68, 0.12)',
                      color: 'var(--accent-rose)',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      fontSize: '10px',
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px'
                    }}
                  >
                    <FileText size={10} /> Rx REQUIRED
                  </span>
                ) : null}
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Select exact strength (mg / ml), dosage form (Tablets / Syrup / Injection), and verified batch expiry
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              padding: '4px',
              display: 'inline-flex',
              alignItems: 'center'
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Variants List */}
        <div style={{ padding: '16px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px', color: 'var(--text-muted)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 700 }}>
              <Layers size={13} color="var(--accent-indigo)" />
              Available Medicine Strengths &amp; Dosage Forms ({variants.length})
            </span>
            {product.rackLocation && (
              <span className="mono" style={{ fontWeight: 700, color: 'var(--text-secondary)' }}>
                Rack: {product.rackLocation}
              </span>
            )}
          </div>

          {variants.map((v) => {
            const stock = Math.max(0, Number(v.currentStock || 0));
            const expInfo = resolveVariantExpiryStatus(v);
            const blocked = stock <= 0 || expInfo.isExpiredOrRecalled;
            const isSelected = selectedVariant?.id === v.id;
            const formBadge = v.dosageForm || '';
            const strengthBadge = v.strength || '';
            const displayTitle =
              [strengthBadge, formBadge, v.packSize].filter(Boolean).join(' • ') || v.variantName || 'Standard';

            return (
              <div
                key={v.id}
                onClick={() => {
                  setSelectedVariantId(v.id);
                  setQuantity(1);
                }}
                style={{
                  padding: '12px 14px',
                  borderRadius: '11px',
                  border: isSelected
                    ? '2px solid var(--accent-indigo)'
                    : blocked
                      ? '1px solid rgba(239, 68, 68, 0.28)'
                      : '1px solid var(--border-subtle)',
                  backgroundColor: isSelected
                    ? 'var(--accent-soft)'
                    : blocked
                      ? 'rgba(239, 68, 68, 0.04)'
                      : 'var(--bg-card)',
                  cursor: 'pointer',
                  display: 'grid',
                  gridTemplateColumns: '1.6fr 1.15fr 0.9fr 0.85fr',
                  alignItems: 'center',
                  gap: '12px',
                  opacity: blocked && !isSelected ? 0.72 : 1,
                  transition: 'all 0.12s ease'
                }}
              >
                {/* Variant Form & Strength */}
                <div>
                  <div style={{ fontWeight: 800, fontSize: '13.5px', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                    <span>{displayTitle}</span>
                    {formBadge && (
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          padding: '1px 7px',
                          borderRadius: '4px',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--accent-indigo)'
                        }}
                      >
                        {formBadge}
                      </span>
                    )}
                  </div>
                  <div className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                      <Barcode size={11} /> {v.barcode || v.sku}
                    </span>
                    {v.batchNumber && <span>Batch: {v.batchNumber}</span>}
                  </div>
                </div>

                {/* Batch & Expiry Status */}
                <div>
                  <span
                    className="mono"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '3px 8px',
                      borderRadius: '5px',
                      fontSize: '10.5px',
                      fontWeight: 700,
                      backgroundColor:
                        expInfo.tone === 'danger'
                          ? 'rgba(239, 68, 68, 0.14)'
                          : expInfo.tone === 'warning'
                            ? 'rgba(245, 158, 11, 0.14)'
                            : expInfo.tone === 'success'
                              ? 'rgba(16, 185, 129, 0.12)'
                              : 'var(--bg-surface-elevated)',
                      color:
                        expInfo.tone === 'danger'
                          ? 'var(--accent-rose)'
                          : expInfo.tone === 'warning'
                            ? 'var(--accent-amber)'
                            : expInfo.tone === 'success'
                              ? 'var(--accent-emerald)'
                              : 'var(--text-muted)',
                      border: '1px solid currentColor'
                    }}
                  >
                    {v.isRecalled ? (
                      <ShieldAlert size={11} />
                    ) : expInfo.isExpiredOrRecalled ? (
                      <XCircle size={11} />
                    ) : expInfo.tone === 'warning' || expInfo.tone === 'danger' ? (
                      <AlertTriangle size={11} />
                    ) : expInfo.tone === 'success' ? (
                      <CheckCircle2 size={11} />
                    ) : (
                      <Calendar size={11} />
                    )}
                    <span>{expInfo.label}</span>
                  </span>
                </div>

                {/* Stock */}
                <div style={{ textAlign: 'center' }}>
                  <span
                    style={{
                      padding: '3px 8px',
                      borderRadius: '5px',
                      fontSize: '11px',
                      fontWeight: 800,
                      backgroundColor: stock <= 0 ? 'rgba(239, 68, 68, 0.14)' : stock <= 5 ? 'rgba(245, 158, 11, 0.14)' : 'rgba(16, 185, 129, 0.12)',
                      color: stock <= 0 ? 'var(--accent-rose)' : stock <= 5 ? 'var(--accent-amber)' : 'var(--accent-emerald)'
                    }}
                  >
                    {stock <= 0 ? 'OUT OF STOCK' : `${stock} in stock`}
                  </span>
                </div>

                {/* Selling Price */}
                <div className="mono" style={{ textAlign: 'right', fontWeight: 800, fontSize: '13.5px', color: 'var(--price-text)' }}>
                  {Money.formatPKR(v.sellingPriceCents ?? product.sellingPriceCents ?? 0)}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer Dispense Controls */}
        <div
          style={{
            padding: '14px 20px',
            borderTop: '1px solid var(--border-subtle)',
            backgroundColor: 'var(--bg-surface-elevated)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '14px',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-secondary)' }}>Quantity:</span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                className="btn-secondary"
                disabled={!canDispenseSelected || quantity <= 1}
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                style={{ padding: '6px 9px' }}
              >
                <Minus size={13} />
              </button>
              <input
                type="number"
                min={1}
                max={Math.max(1, selectedStock)}
                disabled={!canDispenseSelected}
                value={quantity}
                onChange={(e) =>
                  setQuantity(Math.max(1, Math.min(Math.max(1, selectedStock), Math.floor(Number(e.target.value) || 1))))
                }
                className="form-input mono"
                style={{ width: '68px', height: '34px', textAlign: 'center', fontWeight: 800 }}
              />
              <button
                type="button"
                className="btn-secondary"
                disabled={!canDispenseSelected || quantity >= selectedStock}
                onClick={() => setQuantity((q) => Math.min(selectedStock, q + 1))}
                style={{ padding: '6px 9px' }}
              >
                <Plus size={13} />
              </button>
            </div>
            {selectedVariant && selectedExpiry.isExpiredOrRecalled && (
              <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--accent-rose)' }}>
                Blocked: Selected variant batch is expired or recalled.
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!canDispenseSelected}
              onClick={handleDispense}
              style={{ padding: '9px 18px', fontWeight: 800 }}
            >
              <Pill size={14} />
              <span>
                {!selectedVariant
                  ? 'Select Variant'
                  : selectedExpiry.isExpiredOrRecalled
                    ? 'Expired — Dispense Blocked'
                    : selectedStock <= 0
                      ? 'Out of Stock'
                      : `Dispense ${selectedVariant.variantName} • ${Money.formatPKR(unitPriceCents * quantity)}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

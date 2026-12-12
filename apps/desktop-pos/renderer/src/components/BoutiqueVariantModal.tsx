import React, { useState, useEffect } from 'react';
import {
  X,
  Layers,
  Plus,
  Minus,
  Barcode,
  ShoppingBag,
  Tag,
  AlertCircle
} from 'lucide-react';
import { Money } from '../../../../../packages/domain/src/money.ts';
import { getAllPaletteColors, resolveColorHex } from '../utils/boutique-colors.ts';

interface BoutiqueVariantModalProps {
  product: any;
  onClose: () => void;
  onAddToCart: (product: any, variant: any, quantity: number) => void;
}

function getVariantSize(v: any): string {
  return (v?.size || v?.variantName?.split('/')[0]?.trim() || 'Standard').trim();
}

function getVariantColor(v: any): string {
  const parts = (v?.variantName || '').split('/');
  return (v?.color || (parts.length > 1 ? parts[1].trim() : 'Standard')).trim();
}

export const BoutiqueVariantModal: React.FC<BoutiqueVariantModalProps> = ({
  product,
  onClose,
  onAddToCart
}) => {
  const variants: any[] = product.variants || [];
  const [activeViewMode, setActiveViewMode] = useState<'SWATCHES' | 'MATRIX'>('SWATCHES');

  const palette = getAllPaletteColors(product.storeId, variants);

  // Extract unique sizes and colors across all configured variants
  const sizes: string[] = Array.from(new Set(variants.map(getVariantSize)));
  const colors: string[] = Array.from(new Set(variants.map(getVariantColor)));
  const hasColorAxis = colors.length > 0 && !(colors.length === 1 && colors[0] === 'Standard');

  // Default to first in-stock variant so cashier starts on a valid stocked combination when available
  const firstInStock = variants.find((v) => (v.currentStock || 0) > 0) || variants[0];

  const [selectedSize, setSelectedSize] = useState<string>(
    firstInStock ? getVariantSize(firstInStock) : (sizes[0] || 'M')
  );
  const [selectedColor, setSelectedColor] = useState<string>(
    firstInStock ? getVariantColor(firstInStock) : (colors[0] || 'Standard')
  );
  const [quantity, setQuantity] = useState<number>(1);

  // Strictly match exact (Size, Color) combination — NEVER fall back to variants[0]!
  // Un-added combinations resolve to undefined -> Out of Stock.
  const findCombination = (sz: string, col: string) =>
    variants.find((v) => {
      const vSize = getVariantSize(v);
      const vColor = getVariantColor(v);
      return vSize === sz && (!hasColorAxis || vColor === col);
    });

  const currentVariant = findCombination(selectedSize, selectedColor);
  const currentStock = currentVariant ? Math.max(0, Number(currentVariant.currentStock || 0)) : 0;
  const inStock = Boolean(currentVariant) && currentStock > 0;
  const priceCents = currentVariant?.sellingPriceCents || product.sellingPriceCents;

  useEffect(() => {
    if (inStock && quantity > currentStock) {
      setQuantity(currentStock);
    } else if (quantity < 1) {
      setQuantity(1);
    }
  }, [selectedSize, selectedColor, currentStock, inStock]);

  const handleAddCurrent = () => {
    if (!currentVariant || !inStock) return;
    onAddToCart(product, currentVariant, Math.min(quantity, currentStock));
    onClose();
  };

  const handleMatrixCellClick = (variant: any) => {
    if (!variant || (variant.currentStock || 0) <= 0) return;
    onAddToCart(product, variant, 1);
    onClose();
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 1200, padding: '20px' }}>
      <div
        className="modal-content"
        style={{
          maxWidth: '720px',
          width: 'min(94vw, 720px)',
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-strong)',
          boxShadow: 'var(--shadow-card)',
          borderRadius: '16px',
          overflow: 'hidden'
        }}
      >
        {/* Header with Garment Title & Fabric */}
        <div
          style={{
            padding: '18px 24px',
            backgroundColor: 'var(--bg-surface-elevated)',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '14px',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0, flex: '1 1 260px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                backgroundColor: 'var(--accent-soft)',
                border: '1px solid var(--border-accent)',
                color: 'var(--accent-indigo)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <Layers size={20} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)', lineHeight: 1.25 }}>
                {product.name}
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '3px' }}>
                {product.fabric && (
                  <>
                    <span>Fabric: <strong style={{ color: 'var(--text-secondary)' }}>{product.fabric}</strong></span>
                    <span>•</span>
                  </>
                )}
                <span>Category: <strong style={{ color: 'var(--text-secondary)' }}>{product.categoryName || 'Apparel'}</strong></span>
                <span>•</span>
                <span className="mono">Code: {product.sku}</span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
            <div style={{ display: 'flex', backgroundColor: 'var(--bg-inset)', border: '1px solid var(--border-subtle)', borderRadius: '8px', padding: '3px' }}>
              <button
                type="button"
                onClick={() => setActiveViewMode('SWATCHES')}
                style={{
                  background: activeViewMode === 'SWATCHES' ? 'var(--accent-indigo)' : 'transparent',
                  color: activeViewMode === 'SWATCHES' ? '#ffffff' : 'var(--text-secondary)',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '5px 12px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
              >
                Attributes
              </button>
              <button
                type="button"
                onClick={() => setActiveViewMode('MATRIX')}
                style={{
                  background: activeViewMode === 'MATRIX' ? 'var(--accent-indigo)' : 'transparent',
                  color: activeViewMode === 'MATRIX' ? '#ffffff' : 'var(--text-secondary)',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '5px 12px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
              >
                2D Matrix
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              style={{
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                width: '32px',
                height: '32px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div style={{ padding: '22px 24px', maxHeight: 'calc(86vh - 90px)', overflowY: 'auto' }}>
          {activeViewMode === 'SWATCHES' ? (
            <div>
              {/* 1. Size Attribute Selector */}
              <div style={{ marginBottom: '20px' }}>
                <div style={{
                  fontSize: '11px',
                  textTransform: 'uppercase',
                  color: 'var(--text-muted)',
                  fontWeight: 700,
                  letterSpacing: '0.05em',
                  marginBottom: '10px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '8px',
                  flexWrap: 'wrap'
                }}>
                  <span>1. Select Size</span>
                  <span style={{ color: 'var(--accent-text)', textTransform: 'none', fontSize: '12px' }}>
                    Selected: <strong>{selectedSize}</strong>
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {sizes.map((sz) => {
                    const isSelected = selectedSize === sz;
                    const pairVar = findCombination(sz, selectedColor);
                    const pairStock = pairVar ? Number(pairVar.currentStock || 0) : 0;
                    const anySizeStock = variants
                      .filter((v) => getVariantSize(v) === sz)
                      .reduce((sum, v) => sum + Math.max(0, Number(v.currentStock || 0)), 0);

                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setSelectedSize(sz)}
                        style={{
                          minWidth: '64px',
                          padding: '9px 15px',
                          borderRadius: '9px',
                          border: isSelected ? '2px solid var(--accent-indigo)' : '1px solid var(--border-strong)',
                          backgroundColor: isSelected ? 'var(--accent-soft-strong)' : 'var(--bg-surface-elevated)',
                          color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                          opacity: anySizeStock === 0 && !isSelected ? 0.6 : 1,
                          fontWeight: 700,
                          fontSize: '13px',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '2px',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        <span>{sz}</span>
                        <span style={{
                          fontSize: '9.5px',
                          fontWeight: 600,
                          color: pairStock > 0 ? 'var(--accent-emerald)' : 'var(--accent-rose)'
                        }}>
                          {hasColorAxis ? (pairStock > 0 ? `${pairStock} avail` : 'Out') : (anySizeStock > 0 ? `${anySizeStock} avail` : 'Out')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Color Palette / Swatches */}
              {hasColorAxis && (
                <div style={{ marginBottom: '22px' }}>
                  <div style={{
                    fontSize: '11px',
                    textTransform: 'uppercase',
                    color: 'var(--text-muted)',
                    fontWeight: 700,
                    letterSpacing: '0.05em',
                    marginBottom: '10px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '8px',
                    flexWrap: 'wrap'
                  }}>
                    <span>2. Select Colour / Shade</span>
                    <span style={{ color: 'var(--accent-text)', textTransform: 'none', fontSize: '12px' }}>
                      Selected: <strong>{selectedColor}</strong>
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    {colors.map((col) => {
                      const isSelected = selectedColor === col;
                      const sampleVariant = variants.find((v) => getVariantColor(v) === col);
                      const colorHex = resolveColorHex(col, sampleVariant?.colorHex, palette);
                      const pairVariant = findCombination(selectedSize, col);
                      const comboStock = pairVariant ? Math.max(0, Number(pairVariant.currentStock || 0)) : 0;

                      return (
                        <button
                          key={col}
                          type="button"
                          onClick={() => setSelectedColor(col)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '8px 14px',
                            borderRadius: '9px',
                            border: isSelected ? '2px solid var(--accent-indigo)' : '1px solid var(--border-strong)',
                            backgroundColor: isSelected ? 'var(--accent-soft-strong)' : 'var(--bg-surface-elevated)',
                            color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                            opacity: comboStock === 0 && !isSelected ? 0.68 : 1,
                            fontSize: '12.5px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            transition: 'all 0.15s ease'
                          }}
                        >
                          <span
                            style={{
                              width: '15px',
                              height: '15px',
                              borderRadius: '50%',
                              backgroundColor: colorHex,
                              border: '1px solid var(--border-strong)',
                              boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.12)',
                              flexShrink: 0
                            }}
                          />
                          <span>{col}</span>
                          <span style={{
                            fontSize: '10px',
                            fontWeight: 700,
                            padding: '1px 6px',
                            borderRadius: '4px',
                            backgroundColor: comboStock > 0 ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                            color: comboStock > 0 ? 'var(--accent-emerald)' : 'var(--accent-rose)'
                          }}>
                            {comboStock > 0 ? comboStock : 'Out'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. Variant Combination Preview Card (Always visible — shows Out of Stock if combination wasn't added) */}
              <div
                style={{
                  backgroundColor: 'var(--bg-inset)',
                  border: `1px solid ${inStock ? 'var(--border-subtle)' : 'rgba(239, 68, 68, 0.35)'}`,
                  borderRadius: '12px',
                  padding: '15px 18px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                  marginBottom: '20px'
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '4px' }}>
                    {currentVariant?.variantName || (hasColorAxis ? `${selectedSize} / ${selectedColor}` : selectedSize)}
                  </div>
                  {currentVariant ? (
                    <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                      <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <Tag size={12} color="var(--accent-indigo)" /> SKU: <strong>{currentVariant.sku}</strong>
                      </span>
                      <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <Barcode size={12} color="var(--accent-emerald)" /> {currentVariant.barcode}
                      </span>
                    </div>
                  ) : (
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', color: 'var(--accent-rose)', fontWeight: 600 }}>
                      <AlertCircle size={13} />
                      <span>This size & colour combination was not stocked — automatically marked Out of Stock.</span>
                    </div>
                  )}
                </div>

                <div style={{ textAlign: 'right', marginLeft: 'auto' }}>
                  <div className="mono" style={{ fontSize: '18px', fontWeight: 800, color: 'var(--price-text)', marginBottom: '3px' }}>
                    {Money.formatPKR(priceCents)}
                  </div>
                  <span
                    style={{
                      display: 'inline-block',
                      fontSize: '10.5px',
                      fontWeight: 700,
                      padding: '3px 8px',
                      borderRadius: '5px',
                      backgroundColor: inStock ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                      color: inStock ? 'var(--accent-emerald)' : 'var(--accent-rose)',
                      border: `1px solid ${inStock ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.3)'}`
                    }}
                  >
                    {inStock ? `${currentStock} in stock` : 'OUT OF STOCK'}
                  </span>
                </div>
              </div>

              {/* Quantity Stepper & Add Action */}
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    backgroundColor: 'var(--bg-surface-elevated)',
                    borderRadius: '9px',
                    border: '1px solid var(--border-strong)',
                    padding: '3px',
                    opacity: inStock ? 1 : 0.45
                  }}
                >
                  <button
                    type="button"
                    disabled={!inStock}
                    onClick={() => setQuantity(Math.max(1, quantity - 1))}
                    style={{
                      width: '36px',
                      height: '36px',
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-primary)',
                      cursor: inStock ? 'pointer' : 'not-allowed',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Minus size={14} />
                  </button>
                  <span className="mono" style={{ width: '38px', textAlign: 'center', fontWeight: 800, fontSize: '14px', color: 'var(--text-primary)' }}>
                    {inStock ? quantity : 0}
                  </span>
                  <button
                    type="button"
                    disabled={!inStock || quantity >= currentStock}
                    onClick={() => setQuantity(Math.min(currentStock, quantity + 1))}
                    style={{
                      width: '36px',
                      height: '36px',
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-primary)',
                      cursor: inStock && quantity < currentStock ? 'pointer' : 'not-allowed',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Plus size={14} />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={!inStock}
                  onClick={handleAddCurrent}
                  className={inStock ? 'btn-primary' : 'btn-secondary'}
                  style={{
                    flex: 1,
                    minWidth: '240px',
                    height: '44px',
                    fontSize: '13.5px',
                    fontWeight: 700
                  }}
                >
                  <ShoppingBag size={16} />
                  <span>
                    {inStock
                      ? `Add ${quantity}x (${hasColorAxis ? `${selectedSize} / ${selectedColor}` : selectedSize}) — ${Money.formatPKR(priceCents * quantity)}`
                      : `Out of Stock (${hasColorAxis ? `${selectedSize} / ${selectedColor}` : selectedSize})`}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            /* 2D Matrix Table Grid View */
            <div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px' }}>
                Click any available Size × Colour combination cell below to add 1 unit directly to the current sale. Un-added combinations are automatically marked Out of Stock.
              </div>

              <div className="table-container">
                <table className="data-table" style={{ fontSize: '12px' }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>Size \ Colour</th>
                      {colors.map((c) => {
                        const sample = variants.find((v) => getVariantColor(v) === c);
                        const hex = resolveColorHex(c, sample?.colorHex, palette);
                        return (
                          <th key={c} style={{ textAlign: 'center' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: hex, border: '1px solid var(--border-strong)' }} />
                              <span>{c}</span>
                            </span>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {sizes.map((sz) => (
                      <tr key={sz}>
                        <td style={{ fontWeight: 800, color: 'var(--accent-text)', whiteSpace: 'nowrap' }}>
                          {sz}
                        </td>
                        {colors.map((col) => {
                          const v = findCombination(sz, col);
                          const cellStock = v ? Math.max(0, Number(v.currentStock || 0)) : 0;
                          const hasStock = Boolean(v) && cellStock > 0;

                          return (
                            <td key={col} style={{ padding: '8px', textAlign: 'center' }}>
                              <button
                                type="button"
                                disabled={!hasStock}
                                onClick={() => handleMatrixCellClick(v)}
                                style={{
                                  width: '100%',
                                  minWidth: '96px',
                                  padding: '8px 10px',
                                  borderRadius: '8px',
                                  border: hasStock ? '1px solid var(--border-accent)' : '1px solid rgba(239, 68, 68, 0.25)',
                                  backgroundColor: hasStock ? 'var(--accent-soft)' : 'rgba(239, 68, 68, 0.06)',
                                  color: hasStock ? 'var(--text-primary)' : 'var(--accent-rose)',
                                  cursor: hasStock ? 'pointer' : 'not-allowed',
                                  opacity: hasStock ? 1 : 0.72,
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'center',
                                  gap: '2px',
                                  transition: 'all 0.12s ease'
                                }}
                                title={hasStock ? `Add 1x ${sz} / ${col} to Cart` : 'Out of Stock'}
                              >
                                <span className="mono" style={{ fontWeight: 700, fontSize: '12px' }}>
                                  {Money.formatPKR(v?.sellingPriceCents || product.sellingPriceCents)}
                                </span>
                                <span style={{ fontSize: '10px', fontWeight: 700, color: hasStock ? 'var(--accent-emerald)' : 'var(--accent-rose)' }}>
                                  {hasStock ? `${cellStock} in stock` : 'Out of Stock'}
                                </span>
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

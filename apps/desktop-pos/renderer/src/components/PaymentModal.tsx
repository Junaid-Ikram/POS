import React, { useMemo, useState } from 'react';
import {
  Banknote,
  CreditCard,
  QrCode,
  Landmark,
  Gift,
  Building2,
  BookOpen,
  X,
  CheckCircle2,
  AlertTriangle,
  ArrowRightLeft,
  Coins,
  Delete,
  Plus
} from 'lucide-react';
import { Money } from '../../../../../packages/domain/src/money.ts';
import { PaymentEngine, type PaymentTender } from '../../../../../packages/domain/src/payments.ts';
import { PaymentMethod, type AppliedPosCharge } from '../../../../../packages/shared-types/src/index.ts';

export interface PaymentCartSummary {
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  taxLabel?: string;
  isInclusiveTax?: boolean;
  posChargesCents: number;
  appliedCharges?: AppliedPosCharge[];
  roundingCents?: number;
  itemCount?: number;
}

interface PaymentModalProps {
  payableCents: number;
  cartSummary?: PaymentCartSummary;
  customer?: any | null;
  isCustomerCreditLicensed?: boolean;
  onClose: () => void;
  onProcessSale: (payments: PaymentTender[]) => void;
  isProcessing: boolean;
}

const PKR_DENOMINATIONS = [5000, 1000, 500, 100, 50, 20, 10, 5, 2, 1];

function computeSuggestedChangeBreakdown(changeRupees: number): Array<{ note: number; count: number }> {
  let rem = Math.floor(Math.max(0, changeRupees));
  if (rem <= 0) return [];
  const breakdown: Array<{ note: number; count: number }> = [];
  for (const denom of PKR_DENOMINATIONS) {
    if (rem >= denom) {
      const count = Math.floor(rem / denom);
      breakdown.push({ note: denom, count });
      rem -= count * denom;
    }
  }
  return breakdown;
}

function computeSmartQuickAmounts(targetRupees: number): number[] {
  const base = Math.max(0, Math.ceil(targetRupees));
  const candidates = new Set<number>();
  const steps = [50, 100, 500, 1000, 5000];
  for (const step of steps) {
    const next = Math.ceil((base + 1) / step) * step;
    if (next > base) candidates.add(next);
  }
  for (const fixed of [500, 1000, 2000, 3000, 5000, 10000]) {
    if (fixed > base) candidates.add(fixed);
  }
  return Array.from(candidates)
    .sort((a, b) => a - b)
    .slice(0, 4);
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  payableCents,
  cartSummary,
  customer,
  isCustomerCreditLicensed = false,
  onClose,
  onProcessSale,
  isProcessing
}) => {
  const initialRupees = Money.toRupees(payableCents);
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>(PaymentMethod.CASH);
  const [tenderInputStr, setTenderInputStr] = useState<string>(
    Number.isInteger(initialRupees) ? String(initialRupees) : initialRupees.toFixed(2)
  );
  const [isFreshSelection, setIsFreshSelection] = useState<boolean>(true);
  const [paymentsList, setPaymentsList] = useState<PaymentTender[]>([]);
  const [refNumber, setRefNumber] = useState('');

  const parsedRupees = useMemo(() => {
    const n = parseFloat(tenderInputStr);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }, [tenderInputStr]);

  const enteredCents = Money.toCents(parsedRupees);

  // Compute live reconciliation
  const activePayments = useMemo(() => {
    const list = [...paymentsList];
    if (enteredCents > 0 && !paymentsList.some((p) => p.method === selectedMethod)) {
      list.push({
        method: selectedMethod,
        amountCents: enteredCents,
        referenceNumber: refNumber.trim() || undefined
      });
    }
    return list;
  }, [paymentsList, enteredCents, selectedMethod, refNumber]);

  const custProfile = isCustomerCreditLicensed && customer
    ? { creditLimitCents: customer.creditLimitCents, currentBalanceCents: customer.currentBalanceCents }
    : undefined;

  const reconciliation = PaymentEngine.reconcilePayments(
    payableCents,
    activePayments.length > 0 ? activePayments : [{ method: selectedMethod, amountCents: enteredCents }],
    custProfile
  );

  const remainingBeforeCurrentInputCents = useMemo(() => {
    if (paymentsList.length === 0) return payableCents;
    const rec = PaymentEngine.reconcilePayments(payableCents, paymentsList, custProfile);
    return rec.remainingDueCents;
  }, [payableCents, paymentsList, custProfile]);

  const smartQuickNotes = useMemo(
    () => computeSmartQuickAmounts(Money.toRupees(remainingBeforeCurrentInputCents)),
    [remainingBeforeCurrentInputCents]
  );

  const changeBreakdown = useMemo(
    () => computeSuggestedChangeBreakdown(Money.toRupees(reconciliation.changeDueCents)),
    [reconciliation.changeDueCents]
  );

  const setExactAmountForActiveMethod = (method: PaymentMethod) => {
    setSelectedMethod(method);
    const targetRupees = Money.toRupees(remainingBeforeCurrentInputCents);
    setTenderInputStr(Number.isInteger(targetRupees) ? String(targetRupees) : targetRupees.toFixed(2));
    setIsFreshSelection(true);
  };

  const handleAddSplitTender = () => {
    if (enteredCents <= 0) return;
    const newTender: PaymentTender = {
      method: selectedMethod,
      amountCents: enteredCents,
      referenceNumber: refNumber.trim() || undefined
    };
    const updated = [...paymentsList.filter((p) => p.method !== selectedMethod), newTender];
    setPaymentsList(updated);

    const rec = PaymentEngine.reconcilePayments(payableCents, updated, custProfile);
    const remRupees = Money.toRupees(rec.remainingDueCents);
    setTenderInputStr(remRupees > 0 ? (Number.isInteger(remRupees) ? String(remRupees) : remRupees.toFixed(2)) : '0');
    setIsFreshSelection(true);
    setRefNumber('');
  };

  const handleQuickCash = (amtRupees: number) => {
    setSelectedMethod(PaymentMethod.CASH);
    setTenderInputStr(Number.isInteger(amtRupees) ? String(amtRupees) : amtRupees.toFixed(2));
    setIsFreshSelection(false);
  };

  const handleAddDenomination = (addRupees: number) => {
    setSelectedMethod(PaymentMethod.CASH);
    const base = isFreshSelection ? 0 : parsedRupees;
    const next = base + addRupees;
    setTenderInputStr(Number.isInteger(next) ? String(next) : next.toFixed(2));
    setIsFreshSelection(false);
  };

  const handleNumpadPress = (key: string) => {
    if (key === 'CLR') {
      setTenderInputStr('0');
      setIsFreshSelection(true);
      return;
    }
    if (key === 'BS') {
      setTenderInputStr((prev) => {
        if (isFreshSelection || prev.length <= 1) {
          setIsFreshSelection(true);
          return '0';
        }
        return prev.slice(0, -1);
      });
      return;
    }
    if (key === '.') {
      if (isFreshSelection) {
        setTenderInputStr('0.');
        setIsFreshSelection(false);
        return;
      }
      if (!tenderInputStr.includes('.')) {
        setTenderInputStr((prev) => `${prev}.`);
      }
      return;
    }
    if (isFreshSelection || tenderInputStr === '0') {
      setTenderInputStr(key);
      setIsFreshSelection(false);
    } else if (tenderInputStr.length < 10) {
      setTenderInputStr((prev) => `${prev}${key}`);
    }
  };

  const handleCommitCheckout = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (reconciliation.isFullyPaid && !isProcessing) {
      onProcessSale(activePayments);
    }
  };

  const paymentMethods = [
    { id: PaymentMethod.CASH, label: 'Cash (PKR)', icon: <Banknote size={15} /> },
    { id: PaymentMethod.CARD_1LINK, label: '1Link / Card', icon: <CreditCard size={15} /> },
    { id: PaymentMethod.JAZZCASH_QR, label: 'JazzCash QR', icon: <QrCode size={15} /> },
    { id: PaymentMethod.EASYPAISA_QR, label: 'Easypaisa QR', icon: <QrCode size={15} /> },
    { id: PaymentMethod.RAAST, label: 'Raast Instant', icon: <Landmark size={15} /> },
    { id: PaymentMethod.STORE_CREDIT, label: 'Store Credit', icon: <Gift size={15} /> },
    { id: PaymentMethod.BANK_TRANSFER, label: 'Bank Transfer', icon: <Building2 size={15} /> },
    ...(isCustomerCreditLicensed ? [{ id: PaymentMethod.UDHAAR_CREDIT, label: 'Udhaar / Khata', icon: <BookOpen size={15} /> }] : [])
  ];

  const exactTargetRupees = Money.toRupees(remainingBeforeCurrentInputCents);

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '760px', width: '96%' }}>
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              backgroundColor: 'var(--accent-soft)',
              border: '1px solid var(--border-accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--accent-indigo)'
            }}>
              <Banknote size={17} />
            </div>
            <div>
              <h2 style={{ fontSize: '15.5px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                Complete Payment & Cash Settlement
              </h2>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                Enter customer tendered amount to calculate instant cash change and print itemized bill
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px', display: 'flex' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Bill Summary Strip */}
        {cartSummary && (
          <div style={{
            padding: '8px 18px',
            backgroundColor: 'var(--bg-surface-elevated)',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            fontSize: '11.5px'
          }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '14px', color: 'var(--text-secondary)' }}>
              <span>Subtotal: <strong className="mono" style={{ color: 'var(--text-primary)' }}>{Money.formatPKR(cartSummary.subtotalCents)}</strong></span>
              {cartSummary.discountCents > 0 && (
                <span style={{ color: 'var(--accent-emerald)' }}>
                  Discount: <strong className="mono">-{Money.formatPKR(cartSummary.discountCents)}</strong>
                </span>
              )}
              {cartSummary.taxCents > 0 && (
                <span>
                  {cartSummary.taxLabel || 'Tax'}{cartSummary.isInclusiveTax ? ' (Incl.)' : ''}:{' '}
                  <strong className="mono" style={{ color: 'var(--text-primary)' }}>{Money.formatPKR(cartSummary.taxCents)}</strong>
                </span>
              )}
              {(cartSummary.appliedCharges || []).map((chg) => (
                <span key={chg.id}>
                  {chg.name}: <strong className="mono" style={{ color: 'var(--text-primary)' }}>{Money.formatPKR(chg.amountCents)}</strong>
                </span>
              ))}
            </div>
            <div style={{ fontWeight: 800, color: 'var(--price-text)' }} className="mono">
              Bill Total: {Money.formatPKR(payableCents)}
            </div>
          </div>
        )}

        {/* Customer Badge */}
        {customer && (
          <div style={{
            padding: '8px 18px',
            backgroundColor: 'var(--accent-soft)',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: '12px'
          }}>
            <div>Customer: <strong style={{ color: 'var(--text-primary)' }}>{customer.name}</strong> ({customer.phone})</div>
            {isCustomerCreditLicensed && customer.creditLimitCents > 0 && (
              <div style={{ color: 'var(--accent-indigo)', fontWeight: 700 }} className="mono">
                Credit Limit: {Money.formatPKR(customer.creditLimitCents)}
              </div>
            )}
          </div>
        )}

        {/* Errors / Warnings */}
        {reconciliation.errors.length > 0 && (
          <div style={{
            margin: '12px 18px 0 18px',
            padding: '9px 14px',
            backgroundColor: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: '8px',
            color: 'var(--accent-rose)',
            fontSize: '12px',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <AlertTriangle size={15} />
            <span>{reconciliation.errors.join(' | ')}</span>
          </div>
        )}

        <form onSubmit={handleCommitCheckout} className="modal-body" style={{ paddingTop: '14px' }}>
          {/* Payment Method Selector */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${Math.min(4, paymentMethods.length)}, 1fr)`,
            gap: '8px',
            marginBottom: '16px'
          }}>
            {paymentMethods.map((m) => {
              const isSelected = selectedMethod === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setExactAmountForActiveMethod(m.id as PaymentMethod)}
                  style={{
                    padding: '9px 8px',
                    borderRadius: '8px',
                    border: `1.5px solid ${isSelected ? 'var(--accent-indigo)' : 'var(--border-subtle)'}`,
                    backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-card)',
                    color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                    fontWeight: isSelected ? 800 : 600,
                    fontSize: '11.5px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <span style={{ color: isSelected ? 'var(--accent-indigo)' : 'var(--text-muted)', display: 'flex' }}>
                    {m.icon}
                  </span>
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          {/* Main 2-Column Payment Workspace */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: '1.25fr 1fr',
            gap: '16px',
            alignItems: 'stretch'
          }}>
            {/* Left: Tender Input, Quick Cash Notes & Compact Numpad */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label className="form-label" style={{ margin: 0 }}>
                    {selectedMethod === PaymentMethod.CASH ? 'Cash Received from Customer (PKR)' : `Tender Amount (${selectedMethod})`}
                  </label>
                  <button
                    type="button"
                    onClick={() => handleQuickCash(exactTargetRupees)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--accent-indigo)',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      padding: 0
                    }}
                  >
                    Set Exact ({Money.formatPKR(remainingBeforeCurrentInputCents)})
                  </button>
                </div>

                <div style={{ position: 'relative' }}>
                  <span className="mono" style={{
                    position: 'absolute',
                    left: '14px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    fontSize: '15px',
                    fontWeight: 800,
                    color: 'var(--text-muted)'
                  }}>
                    Rs.
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    className="form-input mono"
                    style={{
                      fontSize: '26px',
                      fontWeight: 800,
                      color: 'var(--price-text)',
                      textAlign: 'right',
                      height: '54px',
                      paddingLeft: '52px',
                      paddingRight: '16px'
                    }}
                    value={tenderInputStr}
                    onFocus={(e) => {
                      e.target.select();
                      setIsFreshSelection(true);
                    }}
                    onChange={(e) => {
                      setTenderInputStr(e.target.value);
                      setIsFreshSelection(false);
                    }}
                    autoFocus
                  />
                </div>
              </div>

              {/* Smart Quick Cash Buttons + Additive Note Buttons */}
              {selectedMethod === PaymentMethod.CASH && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: `repeat(${smartQuickNotes.length + 1}, 1fr)`, gap: '6px' }}>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '7px 4px', fontSize: '11px', fontWeight: 800 }}
                      onClick={() => handleQuickCash(exactTargetRupees)}
                    >
                      Exact
                    </button>
                    {smartQuickNotes.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        className="btn-secondary mono"
                        style={{ padding: '7px 4px', fontSize: '11.5px', fontWeight: 800 }}
                        onClick={() => handleQuickCash(amt)}
                      >
                        {amt.toLocaleString('en-PK')}
                      </button>
                    ))}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '6px' }}>
                    {[100, 500, 1000, 5000].map((note) => (
                      <button
                        key={note}
                        type="button"
                        onClick={() => handleAddDenomination(note)}
                        style={{
                          padding: '6px 4px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-accent)',
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent-text)',
                          fontSize: '11px',
                          fontWeight: 800,
                          cursor: 'pointer'
                        }}
                        className="mono"
                      >
                        +{note.toLocaleString('en-PK')}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '6px 4px', fontSize: '11px', fontWeight: 700, color: 'var(--accent-rose)' }}
                      onClick={() => handleNumpadPress('CLR')}
                    >
                      Clear
                    </button>
                  </div>
                </>
              )}

              {/* Compact On-Screen Touch Numpad */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '5px' }}>
                {['7', '8', '9', 'BS', '4', '5', '6', 'CLR', '1', '2', '3', '00', '0', '.'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      if (k === '00') {
                        handleNumpadPress('0');
                        handleNumpadPress('0');
                      } else {
                        handleNumpadPress(k);
                      }
                    }}
                    style={{
                      gridColumn: k === '0' ? 'span 2' : undefined,
                      height: '34px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      color: k === 'CLR' ? 'var(--accent-rose)' : 'var(--text-primary)',
                      fontSize: '13px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                    className="mono"
                  >
                    {k === 'BS' ? <Delete size={14} /> : k}
                  </button>
                ))}
              </div>

              {selectedMethod !== PaymentMethod.CASH && selectedMethod !== PaymentMethod.UDHAAR_CREDIT && (
                <div>
                  <input
                    type="text"
                    placeholder="Card / Wallet Approval or Reference ID # (Optional)"
                    className="form-input mono"
                    style={{ fontSize: '11.5px' }}
                    value={refNumber}
                    onChange={(e) => setRefNumber(e.target.value)}
                  />
                </div>
              )}
            </div>

            {/* Right: Live Cash Settlement & Change Returned Display */}
            <div style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '10px',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '12px'
            }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>Total Bill Payable</span>
                  <span className="mono" style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-primary)' }}>
                    {Money.formatPKR(payableCents)}
                  </span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>Amount Received</span>
                  <span className="mono" style={{ fontSize: '15px', fontWeight: 800, color: 'var(--price-text)' }}>
                    {Money.formatPKR(reconciliation.totalPaidCents)}
                  </span>
                </div>

                {reconciliation.remainingDueCents > 0 && (
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 10px',
                    borderRadius: '7px',
                    backgroundColor: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.25)'
                  }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--accent-rose)' }}>Short / Balance Due</span>
                    <span className="mono" style={{ fontSize: '14px', fontWeight: 800, color: 'var(--accent-rose)' }}>
                      {Money.formatPKR(reconciliation.remainingDueCents)}
                    </span>
                  </div>
                )}
              </div>

              {/* Prominent Change Returned Box */}
              <div style={{
                backgroundColor: reconciliation.changeDueCents > 0 ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-surface-elevated)',
                border: `1.5px solid ${reconciliation.changeDueCents > 0 ? 'rgba(16, 185, 129, 0.45)' : 'var(--border-subtle)'}`,
                borderRadius: '10px',
                padding: '14px 12px',
                textAlign: 'center'
              }}>
                <div style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  color: reconciliation.changeDueCents > 0 ? 'var(--accent-emerald)' : 'var(--text-muted)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  marginBottom: '4px'
                }}>
                  <ArrowRightLeft size={13} />
                  <span>Change Returned to Customer</span>
                </div>

                <div className="mono" style={{
                  fontSize: '28px',
                  fontWeight: 900,
                  color: reconciliation.changeDueCents > 0 ? 'var(--accent-emerald)' : 'var(--text-secondary)',
                  letterSpacing: '-0.5px'
                }}>
                  {Money.formatPKR(reconciliation.changeDueCents)}
                </div>

                {changeBreakdown.length > 0 && (
                  <div style={{
                    marginTop: '10px',
                    paddingTop: '8px',
                    borderTop: '1px dashed rgba(16, 185, 129, 0.35)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '5px',
                    alignItems: 'center'
                  }}>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <Coins size={11} /> Suggested Change Notes:
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '5px' }}>
                      {changeBreakdown.map((b) => (
                        <span
                          key={b.note}
                          className="mono"
                          style={{
                            padding: '2px 7px',
                            borderRadius: '5px',
                            backgroundColor: 'var(--bg-card)',
                            border: '1px solid var(--border-subtle)',
                            fontSize: '10.5px',
                            fontWeight: 800,
                            color: 'var(--text-primary)'
                          }}
                        >
                          {b.count} × Rs. {b.note.toLocaleString('en-PK')}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Split Payment Helper */}
              {reconciliation.remainingDueCents > 0 && enteredCents > 0 && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ width: '100%', padding: '8px', fontSize: '11.5px', fontWeight: 700 }}
                  onClick={handleAddSplitTender}
                >
                  <Plus size={13} /> Add {Money.formatPKR(enteredCents)} as Split Payment
                </button>
              )}
            </div>
          </div>

          {/* Split Tender List */}
          {paymentsList.length > 0 && (
            <div style={{ marginTop: '14px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '6px' }}>
                Applied Split Payments ({paymentsList.length})
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {paymentsList.map((p, i) => (
                  <span
                    key={i}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '4px 10px',
                      backgroundColor: 'var(--bg-card)',
                      borderRadius: '6px',
                      border: '1px solid var(--border-subtle)',
                      fontSize: '11px'
                    }}
                  >
                    <span>{p.method}: <strong className="mono">{Money.formatPKR(p.amountCents)}</strong></span>
                    <button
                      type="button"
                      onClick={() => setPaymentsList(paymentsList.filter((_, idx) => idx !== i))}
                      style={{ background: 'none', border: 'none', color: 'var(--accent-rose)', cursor: 'pointer', padding: 0, display: 'flex' }}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Modal Footer */}
          <div className="modal-footer" style={{ padding: '14px 0 0 0', marginTop: '16px' }}>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isProcessing}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              style={{
                padding: '12px 28px',
                fontSize: '13.5px',
                fontWeight: 800,
                opacity: reconciliation.isFullyPaid ? 1 : 0.5,
                cursor: reconciliation.isFullyPaid ? 'pointer' : 'not-allowed'
              }}
              disabled={!reconciliation.isFullyPaid || isProcessing}
            >
              <CheckCircle2 size={16} />
              <span>
                {isProcessing
                  ? 'Finalizing Sale...'
                  : reconciliation.changeDueCents > 0
                  ? `Complete Sale (Return ${Money.formatPKR(reconciliation.changeDueCents)} Change)`
                  : 'Complete Sale & Print Bill'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

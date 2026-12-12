import React, { useState } from 'react';
import { Banknote, ArrowDownCircle, ArrowUpCircle, AlertTriangle, CheckCircle, X, ShieldAlert } from 'lucide-react';
import { POSBridge } from '../api/pos-bridge.ts';
import { Money } from '../../../../../packages/domain/src/money.ts';

interface ShiftDrawerModalProps {
  shift: any;
  user: any;
  onClose: () => void;
  onShiftClosed: (closedShift: any) => void;
}

export const ShiftDrawerModal: React.FC<ShiftDrawerModalProps> = ({
  shift,
  user,
  onClose,
  onShiftClosed
}) => {
  const [activeTab, setActiveTab] = useState<'MOVEMENTS' | 'CLOSE'>('MOVEMENTS');
  const [movementType, setMovementType] = useState<'CASH_IN' | 'CASH_OUT'>('CASH_OUT');
  const [movementAmountRupees, setMovementAmountRupees] = useState<number>(500);
  const [movementReason, setMovementReason] = useState<string>('Petty cash expense');

  const [countedCashRupees, setCountedCashRupees] = useState<number>(Money.toRupees(shift.expectedCashCents || 0));
  const [closeNotes, setCloseNotes] = useState<string>('Shift concluded normally');
  const [isLoading, setIsLoading] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleCashMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (movementAmountRupees <= 0 || !movementReason.trim()) return;

    setIsLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const res = await POSBridge.shifts.addCashMovement({
        sessionId: shift.id,
        userId: user.id,
        type: movementType,
        amountCents: Money.toCents(movementAmountRupees),
        reason: movementReason
      });

      if (res.success) {
        setSuccessMessage(`Recorded ${movementType === 'CASH_IN' ? 'Cash Addition' : 'Cash Drop'} of Rs. ${movementAmountRupees.toLocaleString()}`);
        setMovementReason('');
      } else {
        setErrorMessage(res.error || 'Failed to record cash movement.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Error recording movement.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmingClose) {
      setConfirmingClose(true);
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const countedCents = Money.toCents(countedCashRupees);
      const res = await POSBridge.shifts.closeShift({
        sessionId: shift.id,
        userId: user.id,
        countedCashCents: countedCents,
        notes: closeNotes
      });

      if (res.success && res.shift) {
        onShiftClosed(res.shift);
      } else {
        setErrorMessage(res.error || 'Failed to close shift.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Error closing shift.');
    } finally {
      setIsLoading(false);
      setConfirmingClose(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '520px' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Banknote size={17} color="var(--accent-cyan)" />
            <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
              Cash Drawer & Till Control
            </h2>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}>
            <X size={18} />
          </button>
        </div>

        {/* Tab Switcher */}
        <div style={{ display: 'flex', borderBottom: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
          <button
            type="button"
            style={{
              flex: 1,
              padding: '12px',
              border: 'none',
              backgroundColor: activeTab === 'MOVEMENTS' ? 'var(--bg-card)' : 'transparent',
              color: activeTab === 'MOVEMENTS' ? 'var(--text-primary)' : 'var(--text-muted)',
              fontWeight: activeTab === 'MOVEMENTS' ? 700 : 500,
              cursor: 'pointer',
              fontSize: '12px'
            }}
            onClick={() => setActiveTab('MOVEMENTS')}
          >
            Cash In / Cash Out
          </button>
          <button
            type="button"
            style={{
              flex: 1,
              padding: '12px',
              border: 'none',
              backgroundColor: activeTab === 'CLOSE' ? 'var(--bg-card)' : 'transparent',
              color: activeTab === 'CLOSE' ? 'var(--text-primary)' : 'var(--text-muted)',
              fontWeight: activeTab === 'CLOSE' ? 700 : 500,
              cursor: 'pointer',
              fontSize: '12px'
            }}
            onClick={() => setActiveTab('CLOSE')}
          >
            Close & Balance Shift
          </button>
        </div>

        <div className="modal-body">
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

          {successMessage && (
            <div style={{
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
              borderRadius: '6px',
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

          {activeTab === 'MOVEMENTS' && (
            <form onSubmit={handleCashMovement}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '14px' }}>
                <button
                  type="button"
                  style={{
                    padding: '10px',
                    borderRadius: '6px',
                    border: `1px solid ${movementType === 'CASH_IN' ? 'var(--accent-emerald)' : 'var(--border-subtle)'}`,
                    backgroundColor: movementType === 'CASH_IN' ? 'rgba(16, 185, 129, 0.15)' : 'var(--bg-card)',
                    color: movementType === 'CASH_IN' ? '#10b981' : 'var(--text-secondary)',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px'
                  }}
                  onClick={() => setMovementType('CASH_IN')}
                >
                  <ArrowDownCircle size={15} /> Cash Addition (In)
                </button>

                <button
                  type="button"
                  style={{
                    padding: '10px',
                    borderRadius: '6px',
                    border: `1px solid ${movementType === 'CASH_OUT' ? 'var(--accent-rose)' : 'var(--border-subtle)'}`,
                    backgroundColor: movementType === 'CASH_OUT' ? 'rgba(239, 68, 68, 0.15)' : 'var(--bg-card)',
                    color: movementType === 'CASH_OUT' ? '#ef4444' : 'var(--text-secondary)',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px'
                  }}
                  onClick={() => setMovementType('CASH_OUT')}
                >
                  <ArrowUpCircle size={15} /> Cash Drop / Petty (Out)
                </button>
              </div>

              <div className="form-group">
                <label className="form-label">Amount (PKR) *</label>
                <input
                  type="number"
                  min="1"
                  step="50"
                  required
                  className="form-input mono"
                  style={{ fontSize: '22px', fontWeight: 800, textAlign: 'center', height: '48px' }}
                  value={movementAmountRupees}
                  onChange={(e) => setMovementAmountRupees(Number(e.target.value))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Reason / Expense Memo *</label>
                <input
                  type="text"
                  required
                  className="form-input"
                  value={movementReason}
                  onChange={(e) => setMovementReason(e.target.value)}
                />
              </div>

              <button
                type="submit"
                className="btn-primary"
                style={{ width: '100%', padding: '12px', fontWeight: 700, marginTop: '10px' }}
                disabled={isLoading}
              >
                Record Movement
              </button>
            </form>
          )}

          {activeTab === 'CLOSE' && (
            <form onSubmit={handleCloseShift}>
              <div style={{ padding: '12px 14px', backgroundColor: 'var(--bg-card)', borderRadius: '8px', marginBottom: '14px', fontSize: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Opening Float:</span>
                  <span className="mono">{Money.formatPKR(shift.openingFloatCents || 0)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Expected in Drawer:</span>
                  <span className="mono" style={{ fontWeight: 700, color: 'var(--accent-cyan)' }}>{Money.formatPKR(shift.expectedCashCents || 0)}</span>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Physically Counted Cash in Drawer (PKR) *</label>
                <input
                  type="number"
                  min="0"
                  step="10"
                  required
                  className="form-input mono"
                  style={{ fontSize: '24px', fontWeight: 800, textAlign: 'center', color: '#10b981', height: '52px' }}
                  value={countedCashRupees}
                  onChange={(e) => setCountedCashRupees(Number(e.target.value))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Shift Closure Notes</label>
                <input
                  type="text"
                  className="form-input"
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                />
              </div>

              <button
                type="submit"
                className="btn-danger"
                style={{ width: '100%', padding: '12px', fontWeight: 700, marginTop: '10px' }}
                disabled={isLoading}
              >
                {confirmingClose ? 'Click Again to Confirm Shift Closure' : 'Finalize & Close Shift (Kick Drawer)'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import { Banknote, AlertTriangle, KeyRound, X } from 'lucide-react';
import { POSBridge } from '../api/pos-bridge.ts';
import { Money } from '../../../../../packages/domain/src/money.ts';

interface ShiftOpenModalProps {
  user: any;
  storeId: string;
  registerId: string;
  onShiftOpened: (shift: any) => void;
}

export const ShiftOpenModal: React.FC<ShiftOpenModalProps> = ({
  user,
  storeId,
  registerId,
  onShiftOpened
}) => {
  const [floatAmountRupees, setFloatAmountRupees] = useState<number>(5000);
  const [notes, setNotes] = useState<string>('Standard morning till float');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleOpen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (floatAmountRupees < 0) return;

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const openingFloatCents = Money.toCents(floatAmountRupees);
      const res = await POSBridge.shifts.openShift({
        storeId,
        registerId,
        userId: user.id,
        openingFloatCents,
        notes
      });

      if (res.success && res.shift) {
        onShiftOpened(res.shift);
      } else {
        setErrorMessage(res.error || 'Failed to open register shift.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Error opening shift.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '440px' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Banknote size={17} color="var(--accent-cyan)" />
            <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
              Open Till Shift & Float
            </h2>
          </div>
        </div>

        {errorMessage && (
          <div style={{
            margin: '14px 20px 0 20px',
            backgroundColor: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            borderRadius: '6px',
            padding: '10px 14px',
            color: '#ef4444',
            fontSize: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <AlertTriangle size={15} />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleOpen} className="modal-body">
          <div style={{ padding: '12px 14px', backgroundColor: 'var(--bg-card)', borderRadius: '8px', marginBottom: '14px', fontSize: '12px' }}>
            <div>Operator: <strong style={{ color: 'var(--text-primary)' }}>{user.fullName}</strong></div>
            <div style={{ color: 'var(--text-muted)', marginTop: '2px' }}>Register: <span className="mono">{registerId}</span></div>
          </div>

          <div className="form-group">
            <label className="form-label">Opening Cash Float (PKR) *</label>
            <input
              type="number"
              min="0"
              step="100"
              required
              className="form-input mono"
              style={{ fontSize: '24px', fontWeight: 800, textAlign: 'center', color: '#10b981', height: '52px' }}
              value={floatAmountRupees}
              onChange={(e) => setFloatAmountRupees(Number(e.target.value))}
              autoFocus
            />
          </div>

          <div className="form-group">
            <label className="form-label">Shift Opening Notes</label>
            <input
              type="text"
              className="form-input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <div className="modal-footer" style={{ marginTop: '16px', padding: '0' }}>
            <button
              type="submit"
              className="btn-primary"
              style={{ width: '100%', padding: '12px', fontWeight: 700 }}
              disabled={isLoading}
            >
              {isLoading ? 'Opening Register...' : 'Open Register Till Shift'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

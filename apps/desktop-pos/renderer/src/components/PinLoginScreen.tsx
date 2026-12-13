import React, { useState, useEffect } from 'react';
import { Lock, ShieldCheck, UserCheck, AlertTriangle, KeyRound, Delete } from 'lucide-react';
import { POSBridge } from '../api/pos-bridge.ts';
import { EntitlementService } from '../services/entitlement.ts';
import { ThemeSwitcher } from './ThemeSwitcher.tsx';
import { BillmateLogo } from './BillmateLogo.tsx';

interface PinLoginScreenProps {
  licensePayload?: any;
  onLoginSuccess: (user: any) => void;
  onLogoutToActivation?: () => void;
}

export const PinLoginScreen: React.FC<PinLoginScreenProps> = ({ licensePayload, onLoginSuccess, onLogoutToActivation }) => {
  const [users, setUsers] = useState<any[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [pin, setPin] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmSwitchLicense, setConfirmSwitchLicense] = useState(false);

  useEffect(() => {
    const loadOperators = async () => {
      try {
        const [u, rolesRes] = await Promise.all([
          POSBridge.auth.getUsers(),
          POSBridge.roles.list().catch(() => ({ customRoles: [] }))
        ]);
        const customRoles = rolesRes?.customRoles || [];
        const eligible = (u || []).filter((usr: any) =>
          EntitlementService.isUserEntitledToLogin(licensePayload, usr, customRoles)
        );
        setUsers(eligible);
        setSelectedUserId((prev) => {
          if (prev && eligible.some((x: any) => x.id === prev)) return prev;
          return eligible.length > 0 ? eligible[0].id : '';
        });
      } catch { /* ignore */ }
    };

    loadOperators();
    window.addEventListener('billmate:sync-replicated', loadOperators);
    return () => window.removeEventListener('billmate:sync-replicated', loadOperators);
  }, [licensePayload]);

  const handleKeyClick = (digit: string) => {
    if (pin.length < 6) {
      setPin((prev) => prev + digit);
      setErrorMessage(null);
    }
  };

  const handleBackspace = () => {
    setPin((prev) => prev.slice(0, -1));
    setErrorMessage(null);
  };

  const handleClear = () => {
    setPin('');
    setErrorMessage(null);
  };

  const handleLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!pin || pin.length < 4 || !selectedUserId) return;

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const res = await POSBridge.auth.loginWithPin(selectedUserId, pin);
      if (res.success && res.user) {
        onLoginSuccess(res.user);
      } else {
        setErrorMessage(res.error || 'Incorrect PIN. Please try again.');
        setPin('');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Login failed.');
      setPin('');
    } finally {
      setIsLoading(false);
    }
  };

  // Physical keyboard listener for PIN entry
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        handleKeyClick(e.key);
      } else if (e.key === 'Backspace') {
        handleBackspace();
      } else if (e.key === 'Enter') {
        handleLogin();
      } else if (e.key === 'Escape') {
        handleClear();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pin, selectedUserId]);

  const selectedUser = users.find((u) => u.id === selectedUserId);

  return (
    <div className="activation-wrapper" style={{ position: 'relative' }}>
      <div style={{ position: 'absolute', top: '24px', right: '28px', zIndex: 10 }}>
        <ThemeSwitcher />
      </div>

      <div className="activation-card" style={{ maxWidth: '420px', padding: '32px 28px' }}>
        
        {/* Brand Badge */}
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '16px' }}>
          <BillmateLogo size={54} glow />
        </div>

        <h1 className="activation-title">Terminal Sign In</h1>
        <p className="activation-subtitle">
          Select operator profile and enter your 4-digit security PIN.
        </p>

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

        {/* User Selection */}
        <div style={{ marginBottom: '16px', textAlign: 'left' }}>
          <label className="form-label">
            Operator Profile
          </label>
          <select
            className="form-select"
            value={selectedUserId}
            onChange={(e) => {
              setSelectedUserId(e.target.value);
              setPin('');
              setErrorMessage(null);
            }}
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName} ({u.role})
              </option>
            ))}
          </select>
          {selectedUser && (
            <div style={{ marginTop: '6px', fontSize: '11px', color: 'var(--accent-cyan)', fontWeight: 600 }}>
              Station Target: {EntitlementService.resolvePostLoginDestination(licensePayload, selectedUser).label}
            </div>
          )}
        </div>

        {/* PIN Display Dots */}
        <div style={{
          display: 'flex',
          justifyContent: 'center',
          gap: '14px',
          margin: '18px 0',
          padding: '14px',
          backgroundColor: 'var(--input-bg)',
          borderRadius: '8px',
          border: '1px solid var(--border-subtle)'
        }}>
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              style={{
                width: '14px',
                height: '14px',
                borderRadius: '50%',
                backgroundColor: pin.length > idx ? 'var(--accent-indigo)' : 'var(--border-strong)',
                border: '2px solid',
                borderColor: pin.length > idx ? 'var(--accent-indigo)' : 'var(--border-subtle)',
                boxShadow: pin.length > idx ? '0 0 10px rgba(99, 102, 241, 0.5)' : 'none',
                transition: 'all 0.15s ease'
              }}
            />
          ))}
        </div>

        {/* Numpad Keypad */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: '8px',
          marginBottom: '20px'
        }}>
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLR', '0', 'BACKSPACE'].map((key) => {
            const isSpecial = key === 'CLR' || key === 'BACKSPACE';
            return (
              <button
                key={key}
                type="button"
                style={{
                  height: '48px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-subtle)',
                  fontSize: isSpecial ? '11px' : '18px',
                  fontWeight: isSpecial ? 600 : 700,
                  backgroundColor: isSpecial ? 'var(--bg-inset)' : 'var(--bg-surface-elevated)',
                  color: key === 'CLR' ? 'var(--accent-rose)' : 'var(--text-primary)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: 'all 0.1s ease'
                }}
                onClick={() => {
                  if (key === 'CLR') handleClear();
                  else if (key === 'BACKSPACE') handleBackspace();
                  else handleKeyClick(key);
                }}
              >
                {key === 'BACKSPACE' ? <Delete size={17} /> : key}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="btn-activate"
          disabled={isLoading || pin.length < 4}
          onClick={() => handleLogin()}
        >
          {isLoading ? 'Verifying PIN...' : `Sign In as ${selectedUser?.fullName || 'Operator'}`}
        </button>

        <div style={{ marginTop: '14px', fontSize: '11px', color: 'var(--text-muted)', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <span className="mono" style={{ fontSize: '10.5px' }}>
              {licensePayload?.license_key ? `License: ${licensePayload.license_key}` : 'Local Terminal Auth'}
            </span>
            {!confirmSwitchLicense && (
              <button
                type="button"
                onClick={() => setConfirmSwitchLicense(true)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  textDecoration: 'underline',
                  fontSize: '10.5px',
                  cursor: 'pointer',
                  padding: 0
                }}
              >
                Switch License
              </button>
            )}
          </div>
          {confirmSwitchLicense && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', borderRadius: '6px', backgroundColor: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
              <span style={{ color: '#ef4444', fontWeight: 700, fontSize: '10.5px' }}>Disconnect active license?</span>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  onClick={() => setConfirmSwitchLicense(false)}
                  style={{ background: 'none', border: '1px solid var(--border-subtle)', borderRadius: '4px', padding: '2px 7px', fontSize: '10px', cursor: 'pointer', color: 'var(--text-secondary)' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const win = window as any;
                    if (win.billmateLicensing?.deactivateLocal) {
                      await win.billmateLicensing.deactivateLocal();
                    } else {
                      localStorage.removeItem('billmate_license_artifact');
                      onLogoutToActivation?.();
                    }
                  }}
                  style={{ backgroundColor: '#ef4444', border: 'none', borderRadius: '4px', padding: '2px 8px', fontSize: '10px', fontWeight: 700, cursor: 'pointer', color: '#ffffff' }}
                >
                  Disconnect
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

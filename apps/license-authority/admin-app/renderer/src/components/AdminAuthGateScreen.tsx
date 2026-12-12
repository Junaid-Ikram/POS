import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Lock,
  KeyRound,
  Server,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  UserPlus
} from 'lucide-react';
import { BillmateLogo } from './BillmateLogo.tsx';
import { AuthorityApiClient, resolveDefaultServerOrigin } from '../api/authority-api.ts';

interface AdminAuthGateScreenProps {
  onAuthenticated: (adminProfile: {
    actor: string;
    userId: string | null;
    role: 'SUPER_ADMIN' | 'OPERATOR' | 'AUDITOR';
  }) => void;
}

export const AdminAuthGateScreen: React.FC<AdminAuthGateScreenProps> = ({ onAuthenticated }) => {
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [initialized, setInitialized] = useState<boolean>(true);
  const [requiresSetupKey, setRequiresSetupKey] = useState<boolean>(false);
  const [vpsMode, setVpsMode] = useState<boolean>(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const [serverUrl, setServerUrl] = useState<string>(() => resolveDefaultServerOrigin());
  const [showServerConfig, setShowServerConfig] = useState(false);

  const [username, setUsername] = useState('admin');
  const [fullName, setFullName] = useState('Licensing Authority Super Admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [rememberSession, setRememberSession] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const checkServerStatus = async () => {
    setCheckingStatus(true);
    setConnectionError(null);
    setFormError(null);
    try {
      const cfg = await AuthorityApiClient.getConnectionConfig();
      if (cfg?.authorityUrl) setServerUrl(cfg.authorityUrl);
      const st = await AuthorityApiClient.getAuthStatus();
      setInitialized(Boolean(st.initialized));
      setRequiresSetupKey(Boolean(st.requiresSetupKey));
      setVpsMode(Boolean(st.vpsMode));
    } catch (err: any) {
      setConnectionError(err?.message || 'Unable to reach License Authority Server.');
      setShowServerConfig(true);
    } finally {
      setCheckingStatus(false);
    }
  };

  useEffect(() => {
    checkServerStatus();
  }, []);

  const handleSaveServerUrl = async () => {
    await AuthorityApiClient.setConnectionConfig(serverUrl);
    await checkServerStatus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!initialized) {
      if (password.length < 10) {
        setFormError('Super Admin password must be at least 10 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setFormError('Password confirmation does not match.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await AuthorityApiClient.setupInitialAdmin({
          username: username.trim(),
          fullName: fullName.trim() || 'Licensing Authority Super Admin',
          password,
          setupKey: setupKey.trim() || undefined
        });
        onAuthenticated({
          actor: `${res.user.username} (${res.user.role})`,
          userId: res.user.id,
          role: res.user.role
        });
      } catch (err: any) {
        setFormError(err?.message || 'Initial Super Admin setup failed.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const res = await AuthorityApiClient.login(username.trim(), password, rememberSession);
      onAuthenticated({
        actor: `${res.user.username} (${res.user.role})`,
        userId: res.user.id,
        role: res.user.role
      });
    } catch (err: any) {
      setFormError(err?.message || 'Invalid administrator credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'var(--bg-app)',
        color: 'var(--text-primary)',
        padding: '24px'
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '460px',
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '14px',
          padding: '28px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
          <BillmateLogo size={38} />
          <div>
            <div style={{ fontSize: '17px', fontWeight: 800, letterSpacing: '-0.01em' }}>
              Billmate Licensing Authority
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <ShieldCheck size={13} color="#10b981" />
              <span>{vpsMode ? 'Hardened Cloud VPS Portal' : 'Sovereign Control Center'}</span>
            </div>
          </div>
        </div>

        {checkingStatus ? (
          <div style={{ padding: '28px 0', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '13px' }}>
            <RefreshCw size={18} style={{ marginBottom: '8px' }} />
            <div>Verifying Licensing Authority authentication status...</div>
          </div>
        ) : connectionError ? (
          <div>
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '8px',
                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                color: '#ef4444',
                fontSize: '12px',
                marginBottom: '16px',
                display: 'flex',
                gap: '8px',
                alignItems: 'flex-start'
              }}
            >
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
              <div>
                <div style={{ fontWeight: 700, marginBottom: '3px' }}>Server Unreachable</div>
                <div>{connectionError}</div>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: '14px' }}>
              <label className="form-label">Authority Server URL</label>
              <input
                type="text"
                className="form-input mono"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="https://license.yourdomain.com"
              />
            </div>

            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', justifyContent: 'center', padding: '10px 16px' }}
              onClick={handleSaveServerUrl}
            >
              Save Endpoint & Retry Connection
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: initialized ? 'rgba(59, 130, 246, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                border: `1px solid ${initialized ? 'rgba(59, 130, 246, 0.28)' : 'rgba(16, 185, 129, 0.3)'}`,
                marginBottom: '18px',
                fontSize: '12px',
                color: 'var(--text-secondary)'
              }}
            >
              {initialized ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Lock size={14} color="#60a5fa" style={{ flexShrink: 0 }} />
                  <span>
                    Sign in with your authorized Licensing Authority account. Unauthenticated access and license creation are blocked.
                  </span>
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  <UserPlus size={15} color="#10b981" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div>
                    <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: '2px' }}>
                      One-Time Initial Super Admin Setup
                    </strong>
                    Create your root <code className="mono">SUPER_ADMIN</code> credentials. Once completed, this setup endpoint is permanently locked.
                  </div>
                </div>
              )}
            </div>

            {formError && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(239, 68, 68, 0.14)',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                  color: '#ef4444',
                  fontSize: '12px',
                  fontWeight: 600,
                  marginBottom: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}
              >
                <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                <span>{formError}</span>
              </div>
            )}

            <div className="form-group" style={{ marginBottom: '12px' }}>
              <label className="form-label">Administrator Username</label>
              <input
                type="text"
                className="form-input mono"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />
            </div>

            {!initialized && (
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Administrator Display Name</label>
                <input
                  type="text"
                  className="form-input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="form-group" style={{ marginBottom: '12px' }}>
              <label className="form-label">Password {!initialized && '(Minimum 10 characters)'}</label>
              <input
                type="password"
                className="form-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={initialized ? 'current-password' : 'new-password'}
                placeholder={initialized ? 'Enter administrator password' : 'Create strong password (10+ chars)'}
                required
              />
            </div>

            {!initialized && (
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Confirm Password</label>
                <input
                  type="password"
                  className="form-input"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Re-enter strong password"
                  required
                />
              </div>
            )}

            {!initialized && requiresSetupKey && (
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">VPS Bootstrap Setup Key (BILLMATE_SETUP_KEY)</label>
                <input
                  type="password"
                  className="form-input mono"
                  value={setupKey}
                  onChange={(e) => setSetupKey(e.target.value)}
                  placeholder="Required server environment setup key"
                  required
                />
              </div>
            )}

            {initialized && (
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '12px',
                  color: 'var(--text-secondary)',
                  marginBottom: '16px',
                  cursor: 'pointer'
                }}
              >
                <input
                  type="checkbox"
                  checked={rememberSession}
                  onChange={(e) => setRememberSession(e.target.checked)}
                />
                <span>Keep this workstation signed in for 12 hours</span>
              </label>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting}
              style={{
                width: '100%',
                justifyContent: 'center',
                padding: '10px 16px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px'
              }}
            >
              <KeyRound size={15} />
              <span>
                {submitting
                  ? 'Authenticating...'
                  : initialized
                    ? 'Sign In to Licensing Authority'
                    : 'Initialize Super Admin & Lock Setup'}
              </span>
            </button>

            <div style={{ marginTop: '16px', paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}>
              <button
                type="button"
                onClick={() => setShowServerConfig((s) => !s)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  fontSize: '11px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: 0
                }}
              >
                <Server size={12} />
                <span>Endpoint: {serverUrl} (Change)</span>
              </button>

              {showServerConfig && (
                <div style={{ marginTop: '10px', display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    className="form-input mono"
                    style={{ fontSize: '11px', padding: '6px 10px' }}
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="https://license.yourdomain.com"
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '6px 12px', fontSize: '11px', flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    onClick={handleSaveServerUrl}
                  >
                    <CheckCircle2 size={12} /> Apply
                  </button>
                </div>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

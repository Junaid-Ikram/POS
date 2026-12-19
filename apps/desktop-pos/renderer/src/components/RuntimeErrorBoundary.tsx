import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { POSBridge } from '../api/pos-bridge.ts';

interface RuntimeErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class RuntimeErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RuntimeErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  public static getDerivedStateFromError(error: Error): RuntimeErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected interface error occurred.'
    };
  }

  public componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    try {
      (POSBridge as any).diagnostics?.captureRuntimeError?.({
        category: 'RUNTIME_ERROR',
        affectedModule: 'REACT_ERROR_BOUNDARY',
        title: `UI Render Recovery: ${(error?.message || 'Component error').slice(0, 90)}`,
        errorMessage: error?.message || 'React render exception',
        errorStack: `${error?.stack || ''}\n${errorInfo?.componentStack || ''}`
      });
    } catch {
      // Never throw inside error boundary reporter
    }
  }

  private handleRecover = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            width: '100vw',
            height: '100vh',
            backgroundColor: 'var(--bg-canvas, #0b1120)',
            color: 'var(--text-primary, #f8fafc)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px'
          }}
        >
          <div
            style={{
              maxWidth: '480px',
              width: '100%',
              padding: '24px',
              borderRadius: '14px',
              backgroundColor: 'var(--bg-card, #111827)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              boxShadow: '0 16px 40px rgba(0, 0, 0, 0.45)',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#ef4444' }}>
              <AlertTriangle size={22} />
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800 }}>
                Interface Component Recovered
              </h3>
            </div>
            <div style={{ fontSize: '12.5px', color: 'var(--text-secondary, #94a3b8)', lineHeight: 1.5 }}>
              A visual dialog encountered an unexpected error and was safely isolated without losing any database transactions or sales data.
            </div>
            {this.state.errorMessage && (
              <div
                className="mono"
                style={{
                  padding: '10px 12px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(239, 68, 68, 0.08)',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  fontSize: '11px',
                  color: '#fca5a5',
                  wordBreak: 'break-word'
                }}
              >
                {this.state.errorMessage}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => window.location.reload()}
                style={{ padding: '8px 14px', fontSize: '12px' }}
              >
                Reload Window
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={this.handleRecover}
                style={{ padding: '8px 16px', fontSize: '12px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <RefreshCw size={14} />
                <span>Resume POS Screen</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

import React, { useEffect, useRef, useState } from 'react';
import { Bell, AlertTriangle, Clock, CheckCircle2, X, RefreshCw, ArrowRight } from 'lucide-react';
import { POSBridge } from '../api/pos-bridge.ts';

interface ExpiryNotificationsBellProps {
  storeId?: string;
  warningDays?: number;
  onNavigateToInventory?: () => void;
}

export const ExpiryNotificationsBell: React.FC<ExpiryNotificationsBellProps> = ({
  storeId,
  warningDays = 30,
  onNavigateToInventory
}) => {
  const [open, setOpen] = useState(false);
  const [payload, setPayload] = useState<{
    summary: {
      totalAlerts: number;
      expiredCount: number;
      critical7DaysCount: number;
      expiringSoonCount: number;
      warningWindowDays: number;
      checkedAt: string;
    };
    alerts: Array<{
      batchId: string;
      productId: string;
      productName: string;
      productSku: string;
      barcode: string;
      unit: string;
      batchNumber: string;
      expiryDate: string;
      daysUntilExpiry: number;
      remainingQty: number;
      currentStock: number;
      isRecalled: boolean;
      status: 'EXPIRED' | 'EXPIRING_CRITICAL' | 'EXPIRING_SOON';
      severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
      message: string;
    }>;
  } | null>(null);
  const [bannerAlert, setBannerAlert] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const announcedSignatureRef = useRef<string>('');
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const fetchAlerts = async () => {
    setLoading(true);
    try {
      const data = await POSBridge.inventory.getExpiryAlerts(storeId, warningDays);
      if (data && data.summary) {
        setPayload(data);
        const urgentCount = (data.summary.expiredCount || 0) + (data.summary.critical7DaysCount || 0);
        const sig = `${storeId || 'default'}:${data.summary.expiredCount}:${data.summary.critical7DaysCount}`;
        if (urgentCount > 0 && announcedSignatureRef.current !== sig) {
          announcedSignatureRef.current = sig;
          const parts: string[] = [];
          if (data.summary.expiredCount > 0) {
            parts.push(`${data.summary.expiredCount} expired product(s)`);
          }
          if (data.summary.critical7DaysCount > 0) {
            parts.push(`${data.summary.critical7DaysCount} expiring within 7 days`);
          }
          setBannerAlert(`Expiry Alert: ${parts.join(' and ')} require attention.`);
        } else if (urgentCount === 0) {
          setBannerAlert(null);
        }
      }
    } catch {
      // Non-fatal in offline/startup transition
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAlerts();
    const timer = setInterval(fetchAlerts, 45000);
    const onUpdated = () => fetchAlerts();
    window.addEventListener('billmate:products-updated', onUpdated);
    window.addEventListener('billmate:sync-replicated', onUpdated);
    return () => {
      clearInterval(timer);
      window.removeEventListener('billmate:products-updated', onUpdated);
      window.removeEventListener('billmate:sync-replicated', onUpdated);
    };
  }, [storeId, warningDays]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const totalAlerts = payload?.summary.totalAlerts || 0;
  const expiredCount = payload?.summary.expiredCount || 0;
  const criticalCount = payload?.summary.critical7DaysCount || 0;
  const hasCritical = expiredCount > 0;
  const hasHigh = criticalCount > 0;

  return (
    <div ref={wrapperRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      <button
        type="button"
        className="btn-secondary"
        onClick={() => {
          setOpen((prev) => !prev);
          if (!open) fetchAlerts();
        }}
        title={
          totalAlerts > 0
            ? `${totalAlerts} Product Expiry Alert(s) (${expiredCount} expired, ${criticalCount} within 7 days)`
            : 'Product Expiry Notifications (All Stock Healthy)'
        }
        style={{
          padding: '6px 9px',
          position: 'relative',
          borderColor: hasCritical
            ? 'rgba(239, 68, 68, 0.5)'
            : hasHigh
              ? 'rgba(245, 158, 11, 0.45)'
              : undefined,
          backgroundColor: hasCritical
            ? 'rgba(239, 68, 68, 0.10)'
            : hasHigh
              ? 'rgba(245, 158, 11, 0.10)'
              : undefined
        }}
      >
        <Bell
          size={15}
          color={
            hasCritical
              ? 'var(--accent-rose)'
              : hasHigh
                ? 'var(--accent-amber)'
                : 'var(--text-secondary)'
          }
        />
        {totalAlerts > 0 && (
          <span
            className="mono"
            style={{
              position: 'absolute',
              top: '-5px',
              right: '-5px',
              minWidth: '17px',
              height: '17px',
              padding: '0 4px',
              borderRadius: '999px',
              backgroundColor: hasCritical ? '#ef4444' : hasHigh ? '#f59e0b' : '#3b82f6',
              color: '#ffffff',
              fontSize: '10px',
              fontWeight: 800,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.35)'
            }}
          >
            {totalAlerts > 99 ? '99+' : totalAlerts}
          </span>
        )}
      </button>

      {/* Non-blocking Urgent Expiry Toast Banner */}
      {bannerAlert && !open && (
        <div
          style={{
            position: 'fixed',
            bottom: '18px',
            right: '20px',
            zIndex: 9400,
            maxWidth: '420px',
            padding: '11px 14px',
            borderRadius: '10px',
            backgroundColor: 'var(--bg-card)',
            border: `1px solid ${hasCritical ? 'rgba(239, 68, 68, 0.55)' : 'rgba(245, 158, 11, 0.5)'}`,
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.38)',
            display: 'flex',
            alignItems: 'center',
            gap: '10px'
          }}
        >
          <AlertTriangle size={18} color={hasCritical ? '#ef4444' : '#f59e0b'} style={{ flexShrink: 0 }} />
          <div style={{ flex: 1, fontSize: '12px', lineHeight: 1.4 }}>
            <div style={{ fontWeight: 800, color: hasCritical ? '#ef4444' : '#f59e0b' }}>
              Product Expiry Notification
            </div>
            <div style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{bannerAlert}</div>
          </div>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '4px 9px', fontSize: '11px', fontWeight: 700 }}
            onClick={() => {
              setBannerAlert(null);
              setOpen(true);
            }}
          >
            View
          </button>
          <button
            type="button"
            onClick={() => setBannerAlert(null)}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px' }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Rich Expiry Alerts Popover Drawer */}
      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            right: 0,
            width: '390px',
            maxHeight: '470px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-strong)',
            borderRadius: '12px',
            boxShadow: '0 14px 36px rgba(0, 0, 0, 0.45)',
            zIndex: 9600,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              padding: '12px 14px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: 'var(--bg-surface-elevated)'
            }}
          >
            <div>
              <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-primary)' }}>
                Product Expiry Alerts ({totalAlerts})
              </div>
              <div style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                Monitoring items expiring within {warningDays} days
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={fetchAlerts}
                disabled={loading}
                style={{ padding: '4px 7px' }}
                title="Recheck expiry notifications now"
              >
                <RefreshCw size={12} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px' }}
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Summary Pills */}
          <div
            style={{
              padding: '8px 14px',
              borderBottom: '1px solid var(--border-subtle)',
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '6px',
              backgroundColor: 'var(--bg-inset)'
            }}
          >
            <div style={{ padding: '5px 8px', borderRadius: '7px', backgroundColor: 'rgba(239, 68, 68, 0.12)', textAlign: 'center' }}>
              <div className="mono" style={{ fontSize: '14px', fontWeight: 800, color: '#ef4444' }}>
                {expiredCount}
              </div>
              <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#ef4444', textTransform: 'uppercase' }}>
                Expired
              </div>
            </div>
            <div style={{ padding: '5px 8px', borderRadius: '7px', backgroundColor: 'rgba(245, 158, 11, 0.12)', textAlign: 'center' }}>
              <div className="mono" style={{ fontSize: '14px', fontWeight: 800, color: '#f59e0b' }}>
                {criticalCount}
              </div>
              <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#f59e0b', textTransform: 'uppercase' }}>
                &le; 7 Days
              </div>
            </div>
            <div style={{ padding: '5px 8px', borderRadius: '7px', backgroundColor: 'rgba(59, 130, 246, 0.12)', textAlign: 'center' }}>
              <div className="mono" style={{ fontSize: '14px', fontWeight: 800, color: '#3b82f6' }}>
                {payload?.summary.expiringSoonCount || 0}
              </div>
              <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#3b82f6', textTransform: 'uppercase' }}>
                8–{warningDays} Days
              </div>
            </div>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {!payload || payload.alerts.length === 0 ? (
              <div style={{ padding: '28px 14px', textAlign: 'center', color: 'var(--text-muted)' }}>
                <CheckCircle2 size={26} color="var(--accent-emerald)" style={{ margin: '0 auto 8px auto' }} />
                <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-primary)' }}>
                  All Tracked Stock Is Fresh
                </div>
                <div style={{ fontSize: '11px', marginTop: '3px' }}>
                  No expired or near-expiry products within {warningDays} days.
                </div>
              </div>
            ) : (
              payload.alerts.map((al) => {
                const isExp = al.status === 'EXPIRED';
                const isCrit = al.status === 'EXPIRING_CRITICAL';
                const accent = isExp ? '#ef4444' : isCrit ? '#f59e0b' : '#3b82f6';
                return (
                  <div
                    key={al.batchId}
                    style={{
                      padding: '9px 11px',
                      borderRadius: '9px',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      border: `1px solid ${isExp ? 'rgba(239, 68, 68, 0.35)' : isCrit ? 'rgba(245, 158, 11, 0.3)' : 'var(--border-subtle)'}`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-primary)' }}>
                        {al.productName}
                      </span>
                      <span
                        className="mono"
                        style={{
                          fontSize: '10px',
                          fontWeight: 800,
                          padding: '2px 7px',
                          borderRadius: '999px',
                          backgroundColor: `${accent}20`,
                          color: accent,
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {al.isRecalled
                          ? 'RECALLED'
                          : al.daysUntilExpiry < 0
                            ? `EXPIRED ${Math.abs(al.daysUntilExpiry)}d AGO`
                            : al.daysUntilExpiry === 0
                              ? 'EXPIRES TODAY'
                              : `IN ${al.daysUntilExpiry}d`}
                      </span>
                    </div>
                    <div className="mono" style={{ fontSize: '10.5px', color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                      <span>Exp: {al.expiryDate} • Lot: {al.batchNumber}</span>
                      <span>Qty: {al.remainingQty} {al.unit}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {onNavigateToInventory && (
            <div style={{ padding: '10px 14px', borderTop: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
              <button
                type="button"
                className="btn-primary"
                style={{ width: '100%', justifyContent: 'center', padding: '7px 12px', fontSize: '11.5px', fontWeight: 700 }}
                onClick={() => {
                  setOpen(false);
                  onNavigateToInventory();
                }}
              >
                <Clock size={13} />
                <span>Manage Batches &amp; Expiry Stock</span>
                <ArrowRight size={13} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

import React, { useState, useEffect } from 'react';
import {
  ChefHat,
  Clock,
  CheckCircle,
  AlertTriangle,
  Play,
  RotateCcw,
  LogOut,
  Bell,
  Utensils,
  Search,
  Filter,
  Volume2,
  VolumeX,
  Printer
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';

interface KitchenDisplayScreenProps {
  currentUser: any;
  onLogout: () => void;
}

export const KitchenDisplayScreen: React.FC<KitchenDisplayScreenProps> = ({
  currentUser,
  onLogout
}) => {
  const [kotOrders, setKotOrders] = useState<any[]>([]);
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'SENT_TO_KITCHEN' | 'PREPARING' | 'READY_FOR_PICKUP'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [currentTime, setCurrentTime] = useState(new Date().toLocaleTimeString());

  const loadKOTQueue = async () => {
    try {
      const queue = await POSBridge.restaurant.getKOTHistory();
      setKotOrders(queue || []);
    } catch {
      // Fallback
    }
  };

  useEffect(() => {
    loadKOTQueue();
    const interval = setInterval(() => {
      loadKOTQueue();
      setCurrentTime(new Date().toLocaleTimeString());
    }, 5000);
    window.addEventListener('billmate:sync-replicated', loadKOTQueue);
    const handleKdsKeys = (e: KeyboardEvent) => {
      if (e.key === 'F12') {
        e.preventDefault();
        onLogout();
      }
    };
    window.addEventListener('keydown', handleKdsKeys);
    return () => {
      clearInterval(interval);
      window.removeEventListener('billmate:sync-replicated', loadKOTQueue);
      window.removeEventListener('keydown', handleKdsKeys);
    };
  }, [onLogout]);

  const handleUpdateStatus = async (orderId: string, newStatus: string) => {
    await POSBridge.restaurant.updateKOTStatus(orderId, newStatus);
    loadKOTQueue();
  };

  // Filter and search (exclude COMPLETED, SETTLED, and merged/CANCELLED tickets)
  const filteredOrders = kotOrders.filter((order) => {
    const isNotDone = order.status !== 'COMPLETED' && order.status !== 'SETTLED' && order.status !== 'CANCELLED';
    if (!isNotDone) return false;

    if (filterStatus !== 'ALL' && order.status !== filterStatus) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchTable = (order.tableName || '').toLowerCase().includes(q);
      const matchKot = (order.kotNumber || '').toLowerCase().includes(q);
      const matchWaiter = (order.waiterName || '').toLowerCase().includes(q);
      const matchItem = (order.items || []).some((it: any) => (it.name || '').toLowerCase().includes(q));
      return matchTable || matchKot || matchWaiter || matchItem;
    }
    return true;
  });

  const countPending = kotOrders.filter((o) => o.status === 'SENT_TO_KITCHEN').length;
  const countPrep = kotOrders.filter((o) => o.status === 'PREPARING').length;
  const countReady = kotOrders.filter((o) => o.status === 'READY_FOR_PICKUP').length;

  const getElapsedTimeMinutes = (isoString?: string) => {
    if (!isoString) return 0;
    const diffMs = Date.now() - new Date(isoString).getTime();
    return Math.max(0, Math.floor(diffMs / 60000));
  };

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      width: '100%',
      backgroundColor: 'var(--bg-canvas)',
      color: 'var(--text-primary)',
      fontFamily: 'var(--font-sans)',
      overflow: 'hidden'
    }}>
      {/* 1. Header Bar */}
      <header style={{
        height: '64px',
        backgroundColor: '#0c121e',
        borderBottom: '1px solid var(--border-subtle)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 20px',
        flexShrink: 0
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{
            width: '38px',
            height: '38px',
            borderRadius: '8px',
            backgroundColor: 'rgba(245, 158, 11, 0.15)',
            border: '1px solid rgba(245, 158, 11, 0.3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#f59e0b'
          }}>
            <ChefHat size={22} />
          </div>
          <div>
            <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>Kitchen Display System (KDS)</span>
              <span className="badge badge-warning" style={{ fontSize: '10px', padding: '2px 8px' }}>LIVE QUEUE</span>
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              Operator: <strong style={{ color: 'var(--text-secondary)' }}>{currentUser?.fullName || 'Kitchen Station'}</strong> • Real-time Order Preparation
            </div>
          </div>
        </div>

        {/* Center: Live Order Metrics */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 14px',
            borderRadius: '8px',
            backgroundColor: countPending > 0 ? 'rgba(239, 68, 68, 0.15)' : 'var(--bg-surface-elevated)',
            border: `1px solid ${countPending > 0 ? 'rgba(239, 68, 68, 0.35)' : 'var(--border-subtle)'}`
          }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: countPending > 0 ? '#ef4444' : 'var(--text-muted)' }}>NEW / RECEIVED</span>
            <span className="mono" style={{ fontSize: '15px', fontWeight: 800, color: countPending > 0 ? '#ef4444' : 'var(--text-primary)' }}>{countPending}</span>
          </div>

          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 14px',
            borderRadius: '8px',
            backgroundColor: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(245, 158, 11, 0.25)'
          }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#f59e0b' }}>IN PREPARATION</span>
            <span className="mono" style={{ fontSize: '15px', fontWeight: 800, color: '#f59e0b' }}>{countPrep}</span>
          </div>

          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 14px',
            borderRadius: '8px',
            backgroundColor: 'rgba(16, 185, 129, 0.12)',
            border: '1px solid rgba(16, 185, 129, 0.25)'
          }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#10b981' }}>READY TO SERVE</span>
            <span className="mono" style={{ fontSize: '15px', fontWeight: 800, color: '#10b981' }}>{countReady}</span>
          </div>
        </div>

        {/* Right: Clock & Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '7px 10px', fontSize: '11px' }}
            onClick={() => setSoundEnabled(!soundEnabled)}
            title={soundEnabled ? 'Mute Kitchen Chime' : 'Unmute Kitchen Chime'}
          >
            {soundEnabled ? <Volume2 size={15} color="#10b981" /> : <VolumeX size={15} color="var(--text-muted)" />}
          </button>

          <div className="mono" style={{ padding: '6px 12px', backgroundColor: 'var(--bg-surface-elevated)', borderRadius: '6px', fontSize: '13px', fontWeight: 700, color: 'var(--accent-cyan)' }}>
            {currentTime}
          </div>

          <button
            type="button"
            className="btn-secondary"
            onClick={onLogout}
            style={{ padding: '7px 12px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px', color: '#ef4444' }}
          >
            <LogOut size={14} />
            <span>Lock / Exit [F12]</span>
          </button>
        </div>
      </header>

      {/* 2. Filter & Search Controls */}
      <div style={{
        padding: '12px 20px',
        backgroundColor: '#0a0e17',
        borderBottom: '1px solid var(--border-subtle)',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '16px',
        flexShrink: 0
      }}>
        {/* Status Filter Buttons */}
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            className={filterStatus === 'ALL' ? 'btn-primary' : 'btn-secondary'}
            style={{ padding: '6px 14px', fontSize: '12px' }}
            onClick={() => setFilterStatus('ALL')}
          >
            All Active ({filteredOrders.length})
          </button>
          <button
            type="button"
            className={filterStatus === 'SENT_TO_KITCHEN' ? 'btn-primary' : 'btn-secondary'}
            style={{ padding: '6px 14px', fontSize: '12px', borderColor: filterStatus === 'SENT_TO_KITCHEN' ? undefined : 'rgba(239, 68, 68, 0.3)' }}
            onClick={() => setFilterStatus('SENT_TO_KITCHEN')}
          >
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#ef4444', display: 'inline-block' }} />
            <span>Received ({countPending})</span>
          </button>
          <button
            type="button"
            className={filterStatus === 'PREPARING' ? 'btn-primary' : 'btn-secondary'}
            style={{ padding: '6px 14px', fontSize: '12px', borderColor: filterStatus === 'PREPARING' ? undefined : 'rgba(245, 158, 11, 0.3)' }}
            onClick={() => setFilterStatus('PREPARING')}
          >
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#f59e0b', display: 'inline-block' }} />
            <span>Cooking ({countPrep})</span>
          </button>
          <button
            type="button"
            className={filterStatus === 'READY_FOR_PICKUP' ? 'btn-primary' : 'btn-secondary'}
            style={{ padding: '6px 14px', fontSize: '12px', borderColor: filterStatus === 'READY_FOR_PICKUP' ? undefined : 'rgba(16, 185, 129, 0.3)' }}
            onClick={() => setFilterStatus('READY_FOR_PICKUP')}
          >
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#10b981', display: 'inline-block' }} />
            <span>Ready ({countReady})</span>
          </button>
        </div>

        {/* Search */}
        <div style={{ position: 'relative', width: '280px' }}>
          <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="text"
            placeholder="Search table, item or KOT #..."
            className="form-input"
            style={{ paddingLeft: '32px', fontSize: '12px', padding: '6px 10px 6px 32px' }}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {/* 3. Kitchen KOT Card Grid */}
      <main style={{
        flex: 1,
        padding: '20px',
        overflowY: 'auto',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
        gap: '16px',
        alignContent: 'flex-start'
      }}>
        {filteredOrders.length === 0 ? (
          <div style={{
            gridColumn: '1 / -1',
            padding: '80px 20px',
            textAlign: 'center',
            color: 'var(--text-muted)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px'
          }}>
            <CheckCircle size={48} color="#10b981" />
            <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--text-primary)' }}>
              All Kitchen Orders Completed!
            </div>
            <div style={{ fontSize: '13px', maxWidth: '400px' }}>
              No pending food preparation tickets in the queue. New orders punched by waiters or cashiers will appear here automatically.
            </div>
          </div>
        ) : (
          filteredOrders.map((order) => {
            const elapsed = getElapsedTimeMinutes(order.createdAt);
            const isCritical = elapsed >= 20;
            const isWarning = elapsed >= 10 && elapsed < 20;

            const timerBg = isCritical ? 'rgba(239, 68, 68, 0.2)' : isWarning ? 'rgba(245, 158, 11, 0.2)' : 'rgba(16, 185, 129, 0.2)';
            const timerColor = isCritical ? '#ef4444' : isWarning ? '#f59e0b' : '#10b981';

            const isPending = order.status === 'SENT_TO_KITCHEN';
            const isCooking = order.status === 'PREPARING';
            const isReady = order.status === 'READY_FOR_PICKUP';

            const cardBorder = isPending ? '#ef4444' : isCooking ? '#f59e0b' : '#10b981';

            return (
              <div
                key={order.id}
                style={{
                  backgroundColor: '#0f1624',
                  borderRadius: '10px',
                  border: `2px solid ${cardBorder}`,
                  display: 'flex',
                  flexDirection: 'column',
                  boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
                  overflow: 'hidden'
                }}
              >
                {/* Ticket Header */}
                <div style={{
                  padding: '12px 14px',
                  backgroundColor: '#161f33',
                  borderBottom: '1px solid var(--border-subtle)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span className="mono" style={{ fontSize: '16px', fontWeight: 900, color: 'var(--text-primary)' }}>
                        {order.tableName || 'Table'}
                      </span>
                      <span className="mono" style={{ fontSize: '11px', color: 'var(--accent-cyan)', fontWeight: 700 }}>
                        {order.kotNumber || order.id}
                      </span>
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                      Waiter: <strong style={{ color: 'var(--text-secondary)' }}>{order.waiterName || 'Server'}</strong>
                    </div>
                  </div>

                  {/* Elapsed Timer */}
                  <div style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    backgroundColor: timerBg,
                    color: timerColor,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontSize: '12px',
                    fontWeight: 800
                  }}>
                    <Clock size={13} />
                    <span>{elapsed}m ago</span>
                  </div>
                </div>

                {/* Items List */}
                <div style={{ flex: 1, padding: '14px', overflowY: 'auto', maxHeight: '280px' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {(order.items || []).map((item: any, idx: number) => (
                      <div
                        key={idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'flex-start',
                          paddingBottom: '8px',
                          borderBottom: idx === order.items.length - 1 ? 'none' : '1px dashed rgba(255,255,255,0.08)'
                        }}
                      >
                        <div style={{ display: 'flex', gap: '10px' }}>
                          <div style={{
                            width: '26px',
                            height: '26px',
                            borderRadius: '4px',
                            backgroundColor: 'rgba(0, 240, 255, 0.15)',
                            color: 'var(--accent-cyan)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 900,
                            fontSize: '13px',
                            flexShrink: 0
                          }}>
                            {item.quantity}x
                          </div>
                          <div>
                            <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)', lineHeight: '1.2' }}>
                              {item.name}
                            </div>
                            {item.notes && (
                              <div style={{
                                fontSize: '11px',
                                color: '#f59e0b',
                                fontWeight: 600,
                                marginTop: '4px',
                                backgroundColor: 'rgba(245, 158, 11, 0.12)',
                                padding: '2px 6px',
                                borderRadius: '4px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}>
                                <AlertTriangle size={11} />
                                <span>Note: {item.notes}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* General Order Notes */}
                  {order.notes && (
                    <div style={{
                      marginTop: '12px',
                      padding: '8px 10px',
                      backgroundColor: 'rgba(239, 68, 68, 0.12)',
                      border: '1px solid rgba(239, 68, 68, 0.25)',
                      borderRadius: '6px',
                      fontSize: '11px',
                      color: '#f87171'
                    }}>
                      <strong>Special Instructions:</strong> {order.notes}
                    </div>
                  )}
                </div>

                {/* Action Button Footer */}
                <div style={{
                  padding: '10px 14px',
                  backgroundColor: '#131b2c',
                  borderTop: '1px solid var(--border-subtle)',
                  display: 'flex',
                  gap: '8px'
                }}>
                  {isPending && (
                    <button
                      type="button"
                      className="btn-primary"
                      style={{
                        flex: 1,
                        padding: '10px',
                        backgroundColor: '#f59e0b',
                        borderColor: '#d97706',
                        color: '#000',
                        fontWeight: 800,
                        fontSize: '13px'
                      }}
                      onClick={() => handleUpdateStatus(order.id, 'PREPARING')}
                    >
                      <Play size={15} /> <span>Start Cooking</span>
                    </button>
                  )}

                  {isCooking && (
                    <button
                      type="button"
                      className="btn-primary"
                      style={{
                        flex: 1,
                        padding: '10px',
                        backgroundColor: '#10b981',
                        borderColor: '#059669',
                        color: '#fff',
                        fontWeight: 800,
                        fontSize: '13px'
                      }}
                      onClick={() => handleUpdateStatus(order.id, 'READY_FOR_PICKUP')}
                    >
                      <CheckCircle size={15} /> <span>Mark Ready to Serve</span>
                    </button>
                  )}

                  {isReady && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{
                        flex: 1,
                        padding: '10px',
                        color: '#10b981',
                        fontWeight: 800,
                        fontSize: '13px'
                      }}
                      onClick={() => handleUpdateStatus(order.id, 'COMPLETED')}
                    >
                      <CheckCircle size={15} /> <span>Complete & Clear Ticket</span>
                    </button>
                  )}

                  {isCooking && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '8px 10px', fontSize: '11px' }}
                      onClick={() => handleUpdateStatus(order.id, 'SENT_TO_KITCHEN')}
                      title="Revert to New"
                    >
                      <RotateCcw size={14} />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </main>
    </div>
  );
};

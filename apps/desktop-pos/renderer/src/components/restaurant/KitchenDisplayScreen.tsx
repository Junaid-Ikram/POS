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
import { ThemeSwitcher } from '../ThemeSwitcher.tsx';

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

  const seenTicketIdsRef = React.useRef<Set<string>>(new Set());

  const playKitchenTicketChime = () => {
    if (!soundEnabled) return;
    try {
      const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(740, ctx.currentTime);
      osc.frequency.setValueAtTime(987.77, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.46);
    } catch {
      // Ignore audio errors
    }
  };

  const loadKOTQueue = async () => {
    try {
      const queue = await POSBridge.restaurant.getKOTQueue();
      const activeList = (queue || []).filter(
        (o: any) => !['COMPLETED', 'SETTLED', 'SERVED', 'BILL_REQUESTED', 'CANCELLED'].includes(o.status)
      );
      let hasNewIncoming = false;
      for (const ord of activeList) {
        if (ord.status === 'SENT_TO_KITCHEN' && !seenTicketIdsRef.current.has(ord.id)) {
          hasNewIncoming = true;
        }
        seenTicketIdsRef.current.add(ord.id);
      }
      if (hasNewIncoming && seenTicketIdsRef.current.size > 0) {
        playKitchenTicketChime();
      }
      setKotOrders(activeList);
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

  // Filter and search (exclude COMPLETED, SETTLED, SERVED, BILL_REQUESTED, and merged/CANCELLED tickets)
  const filteredOrders = kotOrders.filter((order) => {
    const isNotDone = !['COMPLETED', 'SETTLED', 'SERVED', 'BILL_REQUESTED', 'CANCELLED'].includes(order.status);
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
        backgroundColor: 'var(--bg-surface)',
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
            backgroundColor: 'rgba(245, 158, 11, 0.14)',
            border: '1px solid rgba(245, 158, 11, 0.32)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--accent-amber)'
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
            backgroundColor: countPending > 0 ? 'rgba(239, 68, 68, 0.12)' : 'var(--bg-surface-elevated)',
            border: `1px solid ${countPending > 0 ? 'rgba(239, 68, 68, 0.32)' : 'var(--border-subtle)'}`
          }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: countPending > 0 ? 'var(--accent-rose)' : 'var(--text-muted)' }}>NEW / RECEIVED</span>
            <span className="mono" style={{ fontSize: '15px', fontWeight: 800, color: countPending > 0 ? 'var(--accent-rose)' : 'var(--text-primary)' }}>{countPending}</span>
          </div>

          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 14px',
            borderRadius: '8px',
            backgroundColor: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(245, 158, 11, 0.28)'
          }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--accent-amber)' }}>IN PREPARATION</span>
            <span className="mono" style={{ fontSize: '15px', fontWeight: 800, color: 'var(--accent-amber)' }}>{countPrep}</span>
          </div>

          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 14px',
            borderRadius: '8px',
            backgroundColor: 'rgba(16, 185, 129, 0.12)',
            border: '1px solid rgba(16, 185, 129, 0.28)'
          }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--accent-emerald)' }}>READY TO SERVE</span>
            <span className="mono" style={{ fontSize: '15px', fontWeight: 800, color: 'var(--accent-emerald)' }}>{countReady}</span>
          </div>
        </div>

        {/* Right: Theme Switcher, Clock & Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <ThemeSwitcher compact={true} />

          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '7px 10px', fontSize: '11px' }}
            onClick={() => setSoundEnabled(!soundEnabled)}
            title={soundEnabled ? 'Mute Kitchen Chime' : 'Unmute Kitchen Chime'}
          >
            {soundEnabled ? <Volume2 size={15} color="var(--accent-emerald)" /> : <VolumeX size={15} color="var(--text-muted)" />}
          </button>

          <div className="mono" style={{ padding: '6px 12px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', borderRadius: '6px', fontSize: '13px', fontWeight: 700, color: 'var(--accent-cyan)' }}>
            {currentTime}
          </div>

          <button
            type="button"
            className="btn-secondary"
            onClick={onLogout}
            style={{ padding: '7px 12px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--accent-rose)' }}
          >
            <LogOut size={14} />
            <span>Lock / Exit [F12]</span>
          </button>
        </div>
      </header>

      {/* 2. Filter & Search Controls */}
      <div style={{
        padding: '12px 20px',
        backgroundColor: 'var(--bg-surface-elevated)',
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

            const timerBg = isCritical ? 'rgba(239, 68, 68, 0.14)' : isWarning ? 'rgba(245, 158, 11, 0.14)' : 'rgba(16, 185, 129, 0.14)';
            const timerColor = isCritical ? 'var(--accent-rose)' : isWarning ? 'var(--accent-amber)' : 'var(--accent-emerald)';

            const isPending = order.status === 'SENT_TO_KITCHEN';
            const isCooking = order.status === 'PREPARING';
            const isReady = order.status === 'READY_FOR_PICKUP';

            const cardBorder = isPending ? 'var(--accent-rose)' : isCooking ? 'var(--accent-amber)' : 'var(--accent-emerald)';

            return (
              <div
                key={order.id}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderRadius: '12px',
                  border: `2px solid ${cardBorder}`,
                  display: 'flex',
                  flexDirection: 'column',
                  boxShadow: 'var(--shadow-card)',
                  overflow: 'hidden'
                }}
              >
                {/* Ticket Header */}
                <div style={{
                  padding: '12px 14px',
                  backgroundColor: 'var(--bg-surface-elevated)',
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
                    border: '1px solid currentColor',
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
                          borderBottom: idx === order.items.length - 1 ? 'none' : '1px dashed var(--border-subtle)'
                        }}
                      >
                        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                          <div style={{
                            minWidth: '28px',
                            height: '26px',
                            padding: '0 6px',
                            borderRadius: '6px',
                            backgroundColor: 'var(--accent-soft)',
                            border: '1px solid var(--border-accent)',
                            color: 'var(--accent-indigo)',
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
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)', lineHeight: '1.25' }}>
                                {item.name}
                              </span>
                              {Number(item.newlyAddedQty || 0) > 0 && (
                                <span style={{
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  padding: '1px 6px',
                                  borderRadius: '10px',
                                  backgroundColor: 'rgba(239, 68, 68, 0.16)',
                                  border: '1px solid rgba(239, 68, 68, 0.35)',
                                  color: 'var(--accent-rose)'
                                }}>
                                  +{item.newlyAddedQty} NEW
                                </span>
                              )}
                              {item.itemStatus === 'READY_FOR_PICKUP' && Number(item.newlyAddedQty || 0) === 0 && (
                                <span style={{
                                  fontSize: '9px',
                                  fontWeight: 800,
                                  padding: '1px 6px',
                                  borderRadius: '10px',
                                  backgroundColor: 'rgba(16, 185, 129, 0.14)',
                                  color: 'var(--accent-emerald)'
                                }}>
                                  COOKED
                                </span>
                              )}
                              {item.itemStatus === 'SERVED' && Number(item.newlyAddedQty || 0) === 0 && (
                                <span style={{
                                  fontSize: '9px',
                                  fontWeight: 800,
                                  padding: '1px 6px',
                                  borderRadius: '10px',
                                  backgroundColor: 'var(--bg-surface-elevated)',
                                  color: 'var(--text-muted)'
                                }}>
                                  SERVED EARLIER
                                </span>
                              )}
                            </div>
                            {item.notes && (
                              <div style={{
                                fontSize: '11px',
                                color: 'var(--accent-amber)',
                                fontWeight: 700,
                                marginTop: '4px',
                                backgroundColor: 'rgba(245, 158, 11, 0.12)',
                                border: '1px solid rgba(245, 158, 11, 0.25)',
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
                      backgroundColor: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.28)',
                      borderRadius: '6px',
                      fontSize: '11px',
                      color: 'var(--accent-rose)'
                    }}>
                      <strong>Special Instructions:</strong> {order.notes}
                    </div>
                  )}
                </div>

                {/* Action Button Footer */}
                <div style={{
                  padding: '10px 14px',
                  backgroundColor: 'var(--bg-surface-elevated)',
                  borderTop: '1px solid var(--border-subtle)',
                  display: 'flex',
                  gap: '8px'
                }}>
                  {isPending && (
                    <button
                      type="button"
                      style={{
                        flex: 1,
                        padding: '10px 14px',
                        borderRadius: '8px',
                        background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                        border: '1px solid #d97706',
                        color: '#ffffff',
                        fontFamily: 'var(--font-sans)',
                        fontWeight: 800,
                        fontSize: '13px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '7px',
                        boxShadow: '0 4px 12px -2px rgba(245, 158, 11, 0.35)'
                      }}
                      onClick={() => handleUpdateStatus(order.id, 'PREPARING')}
                    >
                      <Play size={15} /> <span>Start Cooking</span>
                    </button>
                  )}

                  {isCooking && (
                    <button
                      type="button"
                      style={{
                        flex: 1,
                        padding: '10px 14px',
                        borderRadius: '8px',
                        background: 'linear-gradient(135deg, #10b981, #059669)',
                        border: '1px solid #059669',
                        color: '#ffffff',
                        fontFamily: 'var(--font-sans)',
                        fontWeight: 800,
                        fontSize: '12px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '7px',
                        boxShadow: 'var(--shadow-glow-emerald)'
                      }}
                      onClick={() => handleUpdateStatus(order.id, 'READY_FOR_PICKUP')}
                    >
                      <Bell size={15} /> <span>Mark Cooked — Notify {order.waiterName || 'Waiter'}</span>
                    </button>
                  )}

                  {isReady && (
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <div style={{
                        padding: '7px 10px',
                        borderRadius: '8px',
                        backgroundColor: 'rgba(16, 185, 129, 0.12)',
                        border: '1px solid rgba(16, 185, 129, 0.32)',
                        color: 'var(--accent-emerald)',
                        fontSize: '11px',
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px'
                      }}>
                        <Bell size={13} />
                        <span>Notified {order.waiterName || 'Waiter'} — Waiting for Pickup</span>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{
                          width: '100%',
                          padding: '7px 10px',
                          color: 'var(--accent-emerald)',
                          borderColor: 'rgba(16, 185, 129, 0.35)',
                          fontWeight: 800,
                          fontSize: '11px'
                        }}
                        onClick={() => handleUpdateStatus(order.id, 'SERVED')}
                      >
                        <CheckCircle size={13} /> <span>Picked Up / Mark Food Served</span>
                      </button>
                    </div>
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

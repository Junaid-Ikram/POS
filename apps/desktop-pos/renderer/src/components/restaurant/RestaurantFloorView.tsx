import React, { useState, useEffect } from 'react';
import {
  Utensils,
  Plus,
  Send,
  Printer,
  CheckCircle,
  Clock,
  User,
  X,
  CreditCard,
  ChefHat,
  Search,
  ArrowRight,
  Layers,
  Sparkles,
  AlertCircle
} from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import { ThemeSwitcher } from '../ThemeSwitcher.tsx';

interface RestaurantFloorViewProps {
  currentUser: any;
  onSelectTableForBilling?: (table: any, order: any) => void;
  onBackToRegister?: () => void;
}

export const RestaurantFloorView: React.FC<RestaurantFloorViewProps> = ({
  currentUser,
  onSelectTableForBilling,
  onBackToRegister
}) => {
  const [floors, setFloors] = useState<any[]>([]);
  const [selectedFloorId, setSelectedFloorId] = useState<string>('floor_ground');
  const [tables, setTables] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [selectedTable, setSelectedTable] = useState<any | null>(null);
  const [activeTableOrder, setActiveTableOrder] = useState<any | null>(null);

  // New Order / Punching State
  const [orderItems, setOrderItems] = useState<any[]>([]);
  const [itemSearch, setItemSearch] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [printedKOT, setPrintedKOT] = useState<any | null>(null);
  const [isTakingOrder, setIsTakingOrder] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState<string>('');
  const [floorNotice, setFloorNotice] = useState<{ type: 'info' | 'error'; text: string } | null>(null);
  const isStandaloneWaiterStation = !onSelectTableForBilling;

  const loadFloorData = async () => {
    setIsLoading(true);
    try {
      const [flrs, tbls, prods] = await Promise.all([
        POSBridge.restaurant.getFloors(),
        POSBridge.restaurant.getTables(),
        POSBridge.products.listAll()
      ]);
      const allProds = prods || [];
      const restaurantFiltered = allProds.filter((p: any) =>
        (p.categoryName || '').toLowerCase().includes('restaurant') ||
        (p.categoryName || '').toLowerCase().includes('food') ||
        (p.categoryName || '').toLowerCase().includes('starter') ||
        (p.categoryName || '').toLowerCase().includes('main') ||
        (p.categoryName || '').toLowerCase().includes('bbq') ||
        (p.categoryName || '').toLowerCase().includes('bread') ||
        (p.categoryName || '').toLowerCase().includes('beverage') ||
        (p.categoryName || '').toLowerCase().includes('dessert') ||
        (p.sku || '').toUpperCase().startsWith('REST-') ||
        (p.name || '').toLowerCase().includes('karahi') ||
        (p.name || '').toLowerCase().includes('biryani') ||
        (p.name || '').toLowerCase().includes('naan') ||
        (p.name || '').toLowerCase().includes('drink')
      );
      setFloors(flrs);
      setTables(tbls);
      setProducts(restaurantFiltered.length > 0 ? restaurantFiltered : allProds);
      if (flrs.length > 0 && (!selectedFloorId || !flrs.some((f: any) => f.id === selectedFloorId))) {
        setSelectedFloorId(flrs[0].id);
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadFloorData();
    window.addEventListener('billmate:sync-replicated', loadFloorData);
    return () => window.removeEventListener('billmate:sync-replicated', loadFloorData);
  }, []);

  const currentFloorTables = tables.filter((t) => !selectedFloorId || t.floorId === selectedFloorId);

  const handleTableClick = async (table: any) => {
    setSelectedTable(table);
    setOrderNotes('');
    if (table.status === 'OCCUPIED' || table.status === 'BILLING') {
      const order = await POSBridge.restaurant.getTableOrder(table.id);
      setActiveTableOrder(order);
      setOrderItems(order ? [...order.items] : []);
      setIsTakingOrder(false);
    } else {
      setActiveTableOrder(null);
      setOrderItems([]);
      setIsTakingOrder(true);
    }
  };

  const handleAddItemToPunch = (prod: any) => {
    const existing = orderItems.find((it) => it.productId === prod.id);
    if (existing) {
      setOrderItems(
        orderItems.map((it) =>
          it.productId === prod.id
            ? { ...it, quantity: it.quantity + 1, totalCents: (it.quantity + 1) * it.unitPriceCents }
            : it
        )
      );
    } else {
      setOrderItems([
        ...orderItems,
        {
          productId: prod.id,
          name: prod.name,
          unitPriceCents: prod.sellingPriceCents,
          quantity: 1,
          totalCents: prod.sellingPriceCents,
          notes: ''
        }
      ]);
    }
  };

  const handleUpdateQty = (productId: string, delta: number) => {
    setOrderItems(
      orderItems
        .map((it) => {
          if (it.productId === productId) {
            const newQty = it.quantity + delta;
            return newQty > 0
              ? { ...it, quantity: newQty, totalCents: newQty * it.unitPriceCents }
              : null;
          }
          return it;
        })
        .filter(Boolean) as any[]
    );
  };

  const handleSendKOT = async () => {
    if (!selectedTable || orderItems.length === 0) return;

    try {
      const res = await POSBridge.restaurant.createKOT({
        tableId: selectedTable.id,
        waiterId: currentUser?.id || 'user_waiter_01',
        waiterName: currentUser?.fullName || 'Bilal (Waiter)',
        items: orderItems,
        notes: orderNotes
      });

      if (res.success && res.kotOrder) {
        setPrintedKOT(res.kotOrder);
        await loadFloorData();
        setSelectedTable((prev: any) => ({
          ...prev,
          status: 'OCCUPIED',
          currentSubtotalCents: res.kotOrder.subtotalCents
        }));
        setActiveTableOrder(res.kotOrder);
        setIsTakingOrder(false);
      }
    } catch (err: any) {
      setFloorNotice({ type: 'error', text: `Error sending KOT: ${err.message}` });
      setTimeout(() => setFloorNotice(null), 4500);
    }
  };

  const handleBillTable = async () => {
    if (!selectedTable || !activeTableOrder) return;
    if (onSelectTableForBilling) {
      onSelectTableForBilling(selectedTable, activeTableOrder);
    } else {
      // Waiter Mode: persist BILLING status in SQLite & broadcast over Sync Relay to Cashier Station!
      await POSBridge.restaurant.updateTableStatus(selectedTable.id, 'BILLING');
      setSelectedTable((prev: any) => (prev ? { ...prev, status: 'BILLING' } : null));
      setFloorNotice({ type: 'info', text: `Table ${selectedTable.tableNumber} marked as BILLING — notified Cashier Station.` });
      setTimeout(() => setFloorNotice(null), 4000);
      await loadFloorData();
    }
  };

  const handleQuickSettleCash = async () => {
    if (!selectedTable) return;
    await POSBridge.restaurant.settleTable(selectedTable.id, 'CASH', currentUser?.id);
    setSelectedTable(null);
    setActiveTableOrder(null);
    setOrderItems([]);
    await loadFloorData();
  };

  const handleMergeSelectedTable = async () => {
    if (!selectedTable || !mergeTargetId) return;
    const res = await POSBridge.restaurant.mergeTables(selectedTable.id, mergeTargetId);
    if (res?.success === false) {
      setFloorNotice({ type: 'error', text: res.error || 'Could not merge tables.' });
      setTimeout(() => setFloorNotice(null), 4500);
      return;
    }
    setMergeTargetId('');
    setSelectedTable(null);
    setActiveTableOrder(null);
    setOrderItems([]);
    await loadFloorData();
  };

  const filteredProducts = products.filter(
    (p) =>
      !itemSearch ||
      p.name.toLowerCase().includes(itemSearch.toLowerCase()) ||
      (p.categoryName && p.categoryName.toLowerCase().includes(itemSearch.toLowerCase()))
  );

  const calculateSubtotal = () => {
    return orderItems.reduce((acc, it) => acc + (it.totalCents || it.unitPriceCents * it.quantity), 0);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'AVAILABLE':
        return { bg: 'rgba(16, 185, 129, 0.12)', border: 'rgba(16, 185, 129, 0.3)', text: '#10b981', label: 'AVAILABLE' };
      case 'OCCUPIED':
        return { bg: 'rgba(239, 68, 68, 0.12)', border: 'rgba(239, 68, 68, 0.35)', text: '#ef4444', label: 'OCCUPIED' };
      case 'BILLING':
        return { bg: 'rgba(6, 182, 212, 0.12)', border: 'rgba(6, 182, 212, 0.35)', text: '#06b6d4', label: 'BILLING' };
      case 'RESERVED':
        return { bg: 'rgba(168, 85, 247, 0.12)', border: 'rgba(168, 85, 247, 0.35)', text: '#a855f7', label: 'RESERVED' };
      default:
        return { bg: 'var(--bg-surface-elevated)', border: 'var(--border-subtle)', text: 'var(--text-muted)', label: status };
    }
  };

  return (
    <div style={{ display: 'flex', height: '100%', width: '100%', backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)', overflow: 'hidden' }}>
      
      {/* 1. Main Floor & Tables Representation Pane */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '20px', gap: '16px', overflowY: 'auto' }}>
        
        {/* Top Header Bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{
                width: '36px',
                height: '36px',
                borderRadius: '8px',
                backgroundColor: 'rgba(99, 102, 241, 0.15)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent-indigo)'
              }}>
                <Utensils size={20} />
              </div>
              <div>
                <h1 style={{ fontSize: '18px', fontWeight: 800, margin: 0, letterSpacing: '-0.01em' }}>
                  Restaurant Floor & KOT Station
                </h1>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  Logged in as: <span style={{ color: 'var(--accent-cyan)', fontWeight: 600 }}>{currentUser?.fullName || 'Staff'}</span> ({currentUser?.role || 'WAITER'})
                </div>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {isStandaloneWaiterStation && <ThemeSwitcher compact={true} />}
            {onBackToRegister && (
              <button
                type="button"
                className="btn-secondary"
                style={isStandaloneWaiterStation ? { color: 'var(--accent-rose)', borderColor: 'rgba(239, 68, 68, 0.35)' } : undefined}
                onClick={onBackToRegister}
              >
                {isStandaloneWaiterStation ? 'Lock / Sign Out' : 'Back to POS Register'}
              </button>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={loadFloorData}
              title="Refresh Floor Status"
            >
              Refresh Floor
            </button>
          </div>
        </div>

        {floorNotice && (
          <div style={{
            padding: '10px 14px',
            borderRadius: '8px',
            backgroundColor: floorNotice.type === 'error' ? 'rgba(239, 68, 68, 0.12)' : 'rgba(6, 182, 212, 0.12)',
            border: `1px solid ${floorNotice.type === 'error' ? 'rgba(239, 68, 68, 0.35)' : 'rgba(6, 182, 212, 0.35)'}`,
            color: floorNotice.type === 'error' ? 'var(--accent-rose)' : 'var(--accent-cyan)',
            fontSize: '12px',
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: '7px'
          }}>
            {floorNotice.type === 'error' ? <AlertCircle size={14} /> : <CheckCircle size={14} />}
            <span>{floorNotice.text}</span>
          </div>
        )}

        {/* Floor Selection Tabs */}
        <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '12px' }}>
          {floors.map((floor) => {
            const isSelected = selectedFloorId === floor.id;
            return (
              <button
                key={floor.id}
                type="button"
                onClick={() => setSelectedFloorId(floor.id)}
                style={{
                  padding: '8px 18px',
                  borderRadius: '20px',
                  fontSize: '13px',
                  fontWeight: 700,
                  border: `1px solid ${isSelected ? 'var(--accent-indigo)' : 'var(--border-subtle)'}`,
                  backgroundColor: isSelected ? 'var(--accent-indigo)' : 'var(--bg-card)',
                  color: isSelected ? '#ffffff' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
              >
                {floor.name}
              </button>
            );
          })}
        </div>

        {/* Legend */}
        <div style={{ display: 'flex', gap: '16px', fontSize: '11px', color: 'var(--text-muted)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#10b981' }} />
            <span>Available ({tables.filter((t) => t.status === 'AVAILABLE').length})</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#ef4444' }} />
            <span>Occupied ({tables.filter((t) => t.status === 'OCCUPIED').length})</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#06b6d4' }} />
            <span>Billing</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#a855f7' }} />
            <span>Reserved</span>
          </div>
        </div>

        {/* Interactive Floor Table Grid */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
          gap: '16px',
          flex: 1
        }}>
          {currentFloorTables.map((table) => {
            const statusStyle = getStatusColor(table.status);
            const isSelected = selectedTable?.id === table.id;

            return (
              <div
                key={table.id}
                onClick={() => handleTableClick(table)}
                style={{
                  backgroundColor: isSelected ? 'rgba(99, 102, 241, 0.15)' : 'var(--bg-card)',
                  border: `2px solid ${isSelected ? 'var(--accent-indigo)' : statusStyle.border}`,
                  borderRadius: '12px',
                  padding: '16px',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  minHeight: '140px',
                  position: 'relative'
                }}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)' }}>
                      {table.tableNumber}
                    </div>
                    <span style={{
                      fontSize: '9px',
                      fontWeight: 800,
                      padding: '3px 7px',
                      borderRadius: '10px',
                      backgroundColor: statusStyle.bg,
                      color: statusStyle.text,
                      letterSpacing: '0.05em'
                    }}>
                      {statusStyle.label}
                    </span>
                  </div>

                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                    {table.seats} Seats
                  </div>

                  {table.activeWaiterName && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--accent-cyan)', marginTop: '8px' }}>
                      <User size={12} />
                      <span>{table.activeWaiterName}</span>
                    </div>
                  )}

                  {table.occupiedSince && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
                      <Clock size={11} />
                      <span>Since {table.occupiedSince}</span>
                    </div>
                  )}
                </div>

                {table.currentSubtotalCents > 0 && (
                  <div style={{
                    marginTop: '12px',
                    paddingTop: '8px',
                    borderTop: '1px solid var(--border-subtle)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                  }}>
                    <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Bill:</span>
                    <span className="mono" style={{ fontSize: '13px', fontWeight: 800, color: 'var(--accent-cyan)' }}>
                      {Money.formatPKR(table.currentSubtotalCents)}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

      </div>

      {/* 2. Right Pane: Table Order Controller & Menu Selection */}
      <div style={{
        width: '440px',
        backgroundColor: 'var(--bg-card)',
        borderLeft: '1px solid var(--border-subtle)',
        display: 'flex',
        flexDirection: 'column'
      }}>
        {selectedTable ? (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            
            {/* Table Header Details */}
            <div style={{ padding: '16px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)' }}>
                  {selectedTable.tableNumber} — Order Details
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  Status: <span style={{ color: getStatusColor(selectedTable.status).text, fontWeight: 700 }}>{selectedTable.status}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTable(null)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Menu Item Quick Selector (for punching new items) */}
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
              <div style={{ position: 'relative', marginBottom: '8px' }}>
                <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="text"
                  placeholder="Search restaurant menu items..."
                  className="form-input"
                  style={{ paddingLeft: '32px', fontSize: '12px', height: '34px' }}
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '4px' }}>
                {filteredProducts.slice(0, 5).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: '11px', padding: '4px 8px', whiteSpace: 'nowrap' }}
                    onClick={() => handleAddItemToPunch(p)}
                  >
                    + {p.name} ({Money.formatPKR(p.sellingPriceCents)})
                  </button>
                ))}
              </div>
            </div>

            {/* Active Items List */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '8px' }}>
                Order Items ({orderItems.length})
              </div>

              {orderItems.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '30px 10px', color: 'var(--text-muted)', fontSize: '12px' }}>
                  No items punched yet. Click items above to take table order.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {orderItems.map((item) => (
                    <div
                      key={item.productId}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        backgroundColor: 'var(--bg-surface-elevated)',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-subtle)'
                      }}
                    >
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)' }}>
                          {item.name}
                        </div>
                        <div className="mono" style={{ fontSize: '11px', color: 'var(--accent-cyan)' }}>
                          {Money.formatPKR(item.unitPriceCents)}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', backgroundColor: 'var(--bg-card)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                          <button
                            type="button"
                            onClick={() => handleUpdateQty(item.productId, -1)}
                            style={{ background: 'none', border: 'none', color: 'var(--text-primary)', padding: '2px 8px', cursor: 'pointer', fontWeight: 700 }}
                          >
                            -
                          </button>
                          <span className="mono" style={{ padding: '0 6px', fontSize: '12px', fontWeight: 700 }}>
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleUpdateQty(item.productId, 1)}
                            style={{ background: 'none', border: 'none', color: 'var(--text-primary)', padding: '2px 8px', cursor: 'pointer', fontWeight: 700 }}
                          >
                            +
                          </button>
                        </div>

                        <div className="mono" style={{ width: '70px', textAlign: 'right', fontSize: '12px', fontWeight: 700 }}>
                          {Money.formatPKR(item.totalCents || item.unitPriceCents * item.quantity)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Special Instructions */}
            <div style={{ padding: '0 16px 12px 16px' }}>
              <input
                type="text"
                placeholder="Kitchen notes: e.g. Medium spice, No onions, Fast service"
                className="form-input"
                style={{ fontSize: '11px' }}
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
              />
            </div>

            {/* Bottom Actions & Total */}
            <div style={{
              padding: '16px',
              borderTop: '1px solid var(--border-subtle)',
              backgroundColor: 'var(--bg-surface-elevated)',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)' }}>Table Subtotal</span>
                <span className="mono" style={{ fontSize: '20px', fontWeight: 800, color: 'var(--accent-cyan)' }}>
                  {Money.formatPKR(calculateSubtotal())}
                </span>
              </div>

              {/* Waiter Actions */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ padding: '10px', fontSize: '12px', fontWeight: 700 }}
                  onClick={handleSendKOT}
                  disabled={orderItems.length === 0}
                >
                  <Send size={14} />
                  <span>Send KOT</span>
                </button>

                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '10px', fontSize: '12px', fontWeight: 700 }}
                  onClick={handleBillTable}
                  disabled={selectedTable.status === 'AVAILABLE' && orderItems.length === 0}
                >
                  <CreditCard size={14} />
                  <span>{isStandaloneWaiterStation ? 'Request Bill' : 'Bill at Counter'}</span>
                </button>
              </div>

              {/* Merge Table Option */}
              {selectedTable.status === 'OCCUPIED' && tables.filter((t) => t.id !== selectedTable.id).length > 0 && (
                <div style={{ display: 'flex', gap: '6px' }}>
                  <select
                    className="form-select"
                    style={{ fontSize: '11px', height: '32px', flex: 1 }}
                    value={mergeTargetId}
                    onChange={(e) => setMergeTargetId(e.target.value)}
                  >
                    <option value="">Merge / Transfer Bill to Table...</option>
                    {tables.filter((t) => t.id !== selectedTable.id).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.tableNumber} ({t.status})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '4px 10px', fontSize: '11px' }}
                    disabled={!mergeTargetId}
                    onClick={handleMergeSelectedTable}
                  >
                    Merge
                  </button>
                </div>
              )}

              {/* Cashier Direct Settlement */}
              {(currentUser?.role === 'CASHIER' || currentUser?.role === 'ADMIN' || currentUser?.role === 'MANAGER') && selectedTable.status === 'OCCUPIED' && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ width: '100%', padding: '8px', fontSize: '11px', color: '#10b981', borderColor: 'rgba(16, 185, 129, 0.4)' }}
                  onClick={handleQuickSettleCash}
                >
                  <CheckCircle size={13} />
                  <span>Quick Cash Settle & Free Table</span>
                </button>
              )}
            </div>

          </div>
        ) : (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '30px', textAlign: 'center', color: 'var(--text-muted)' }}>
            <Utensils size={40} style={{ opacity: 0.3, marginBottom: '12px' }} />
            <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '4px' }}>
              Select a Table
            </div>
            <div style={{ fontSize: '12px', maxWidth: '240px' }}>
              Click any table on the floor layout to take orders, send KOT to the kitchen, or request billing.
            </div>
          </div>
        )}
      </div>

      {/* 3. Official KOT Kitchen Ticket Printout Preview Modal */}
      {printedKOT && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '360px', textAlign: 'center' }}>
            <div style={{
              backgroundColor: '#ffffff',
              color: '#000000',
              fontFamily: 'Courier New, Courier, monospace',
              padding: '16px',
              borderRadius: '6px',
              fontSize: '12px',
              lineHeight: '1.4',
              textAlign: 'left'
            }}>
              <div style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '14px', borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '8px' }}>
                ━━━━━━━━━━━━━━━━━━━━<br />
                KOT {printedKOT.kotNumber}<br />
                TABLE: {printedKOT.tableName}<br />
                WAITER: {printedKOT.waiterName}<br />
                ━━━━━━━━━━━━━━━━━━━━
              </div>

              <div style={{ marginBottom: '10px' }}>
                {printedKOT.items.map((it: any, idx: number) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ fontWeight: 'bold' }}>{it.name}</span>
                    <span>×{it.quantity}</span>
                  </div>
                ))}
              </div>

              {printedKOT.notes && (
                <div style={{ fontSize: '11px', fontStyle: 'italic', marginBottom: '8px', borderTop: '1px dotted #888', paddingTop: '4px' }}>
                  Notes: {printedKOT.notes}
                </div>
              )}

              <div style={{ textAlign: 'center', fontSize: '11px', borderTop: '1px dashed #000', paddingTop: '6px' }}>
                Time: {new Date(printedKOT.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}<br />
                ━━━━━━━━━━━━━━━━━━━━
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', marginTop: '16px' }}>
              <button
                type="button"
                className="btn-primary"
                style={{ flex: 1, padding: '8px' }}
                onClick={() => setPrintedKOT(null)}
              >
                <CheckCircle size={14} /> KOT Dispatched to Kitchen
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

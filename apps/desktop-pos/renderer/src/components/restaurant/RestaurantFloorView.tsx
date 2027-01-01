import React, { useState, useEffect, useRef } from 'react';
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
  Bell,
  Users,
  AlertCircle,
  Volume2,
  VolumeX,
  Receipt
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
  const [selectedFloorId, setSelectedFloorId] = useState<string>('');
  const [tables, setTables] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [activeKOTs, setActiveKOTs] = useState<any[]>([]);
  const [storeSettings, setStoreSettings] = useState<any>(null);
  const [selectedTable, setSelectedTable] = useState<any | null>(null);
  const [activeTableOrder, setActiveTableOrder] = useState<any | null>(null);

  // Order Punching State
  const [orderItems, setOrderItems] = useState<any[]>([]);
  const [guestCount, setGuestCount] = useState<number>(2);
  const [itemSearch, setItemSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [orderNotes, setOrderNotes] = useState('');
  const [printedKOT, setPrintedKOT] = useState<any | null>(null);
  const [guestCheckPreview, setGuestCheckPreview] = useState<{ table: any; order: any } | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState<string>('');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [floorNotice, setFloorNotice] = useState<{ type: 'info' | 'error' | 'success'; text: string } | null>(null);

  const alertedReadyKotIdsRef = useRef<Set<string>>(new Set());
  const selectedTableIdRef = useRef<string | null>(null);
  const isStandaloneWaiterStation = !onSelectTableForBilling;

  useEffect(() => {
    selectedTableIdRef.current = selectedTable?.id || null;
  }, [selectedTable?.id]);

  const showNotice = (type: 'info' | 'error' | 'success', text: string) => {
    setFloorNotice({ type, text });
    setTimeout(() => {
      setFloorNotice((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  const playWaiterReadyChime = () => {
    if (!soundEnabled) return;
    try {
      const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc1 = ctx.createOscillator();
      const gain = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(880, ctx.currentTime);
      osc1.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.22, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
      osc1.connect(gain);
      gain.connect(ctx.destination);
      osc1.start();
      osc1.stop(ctx.currentTime + 0.56);
    } catch {
      // Ignore audio restrictions
    }
  };

  const isKotOwnedByLoggedWaiter = (kot: any): boolean => {
    if (!kot) return false;
    const roleUpper = String(currentUser?.role || '').toUpperCase();
    const myId = String(currentUser?.id || '').trim();
    const myName = String(currentUser?.fullName || currentUser?.username || '').trim().toLowerCase();
    const kotWaiterId = String(kot.waiterId || '').trim();
    const kotWaiterName = String(kot.waiterName || '').trim().toLowerCase();

    if (myId && kotWaiterId) {
      return kotWaiterId === myId;
    }
    if (myName && kotWaiterName) {
      return kotWaiterName === myName;
    }
    // Managers/Admins without waiter ID match only see general overview, not personal waiter chime
    return roleUpper !== 'WAITER' && !kotWaiterId;
  };

  const loadFloorData = async (silent = false) => {
    try {
      const [flrs, tbls, prods, kots, settings] = await Promise.all([
        POSBridge.restaurant.getFloors(),
        POSBridge.restaurant.getTables(),
        POSBridge.products.listAll(),
        POSBridge.restaurant.getKOTQueue().catch(() => []),
        POSBridge.settings.get().catch(() => null)
      ]);
      const safeFloors = flrs || [];
      const safeTables = tbls || [];
      const allProds = prods || [];
      const safeKots = kots || [];

      setFloors(safeFloors);
      setTables(safeTables);
      setProducts(allProds);
      setActiveKOTs(safeKots);
      if (settings) setStoreSettings(settings);

      if (safeFloors.length > 0) {
        setSelectedFloorId((curr) =>
          curr && safeFloors.some((f: any) => f.id === curr) ? curr : safeFloors[0].id
        );
      }

      // Check for newly cooked orders specifically belonging to THIS waiter!
      let shouldChime = false;
      for (const k of safeKots) {
        if (k.status === 'READY_FOR_PICKUP' && isKotOwnedByLoggedWaiter(k)) {
          if (!alertedReadyKotIdsRef.current.has(k.id)) {
            alertedReadyKotIdsRef.current.add(k.id);
            shouldChime = true;
          }
        }
      }
      if (shouldChime) {
        playWaiterReadyChime();
      }

      // Keep open drawer synchronized if a table is currently selected
      const openTableId = selectedTableIdRef.current;
      if (openTableId) {
        const refreshedTable = safeTables.find((t: any) => t.id === openTableId);
        if (refreshedTable) {
          setSelectedTable(refreshedTable);
          if (refreshedTable.status === 'OCCUPIED' || refreshedTable.status === 'BILLING') {
            const latestOrder = await POSBridge.restaurant.getTableOrder(openTableId);
            setActiveTableOrder(latestOrder);
            if (!silent && latestOrder) {
              setOrderItems([...(latestOrder.items || [])]);
            }
          }
        }
      }
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    loadFloorData(false);
    const onSync = () => loadFloorData(true);
    window.addEventListener('billmate:sync-replicated', onSync);
    const interval = setInterval(() => loadFloorData(true), 4000);
    return () => {
      window.removeEventListener('billmate:sync-replicated', onSync);
      clearInterval(interval);
    };
  }, [currentUser?.id, soundEnabled]);

  const currentFloorTables = tables.filter((t) => !selectedFloorId || t.floorId === selectedFloorId);

  // Orders marked READY_FOR_PICKUP by Chef specifically for the currently signed-in Waiter
  const myReadyPickupOrders = activeKOTs.filter(
    (k) => k.status === 'READY_FOR_PICKUP' && isKotOwnedByLoggedWaiter(k)
  );

  const categories: string[] = Array.from(
    new Set(
      products
        .map((p) => String(p.categoryName || 'Menu Items').trim())
        .filter(Boolean)
    )
  );

  const filteredProducts = products.filter((p) => {
    const cat = String(p.categoryName || 'Menu Items').trim();
    if (selectedCategory !== 'ALL' && cat !== selectedCategory) return false;
    if (!itemSearch.trim()) return true;
    const q = itemSearch.toLowerCase();
    return (
      String(p.name || '').toLowerCase().includes(q) ||
      cat.toLowerCase().includes(q) ||
      String(p.sku || '').toLowerCase().includes(q)
    );
  });

  const handleTableClick = async (table: any) => {
    setSelectedTable(table);
    setOrderNotes('');
    if (table.status === 'OCCUPIED' || table.status === 'BILLING') {
      const order = await POSBridge.restaurant.getTableOrder(table.id);
      setActiveTableOrder(order);
      setOrderItems(order ? [...(order.items || [])] : []);
      setGuestCount(Number(order?.guestCount || table.guestCount || 2));
    } else {
      setActiveTableOrder(null);
      setOrderItems([]);
      setGuestCount(Math.min(4, Number(table.seats || 4)));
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
          sku: prod.sku,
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

  const handleUpdateItemNote = (productId: string, note: string) => {
    setOrderItems(
      orderItems.map((it) => (it.productId === productId ? { ...it, notes: note } : it))
    );
  };

  const handleSendKOT = async () => {
    if (!selectedTable || orderItems.length === 0) return;

    try {
      const res = await POSBridge.restaurant.createKOT({
        tableId: selectedTable.id,
        waiterId: currentUser?.id || 'usr_waiter',
        waiterName: currentUser?.fullName || currentUser?.username || 'Waiter',
        guestCount,
        items: orderItems,
        notes: orderNotes
      });

      if (res.success && res.kotOrder) {
        setPrintedKOT(res.kotOrder);
        setActiveTableOrder(res.kotOrder);
        setOrderItems([...(res.kotOrder.items || [])]);
        setOrderNotes('');
        await loadFloorData(true);
        showNotice('success', `KOT ${res.kotOrder.kotNumber} sent to Kitchen (Chef) for ${selectedTable.tableNumber}.`);
      } else if (res?.error) {
        showNotice('error', res.error);
      }
    } catch (err: any) {
      showNotice('error', `Error sending KOT: ${err.message}`);
    }
  };

  const handleMarkFoodServed = async (orderToServe?: any) => {
    const targetOrder = orderToServe || activeTableOrder;
    if (!targetOrder?.id) return;

    const res = await POSBridge.restaurant.updateKOTStatus(targetOrder.id, 'SERVED');
    if (res?.success === false) {
      showNotice('error', res.error || 'Failed to mark food as served.');
      return;
    }

    alertedReadyKotIdsRef.current.delete(targetOrder.id);
    if (activeTableOrder?.id === targetOrder.id && res?.order) {
      setActiveTableOrder(res.order);
    }
    await loadFloorData(true);
    showNotice('success', `Food marked as SERVED on ${targetOrder.tableName || selectedTable?.tableNumber || 'Table'}. Ready to generate bill when guests finish.`);
  };

  const handleGenerateGuestBill = async () => {
    if (!selectedTable || !activeTableOrder) return;

    // Update KOT to BILL_REQUESTED & table status to BILLING so Cashier Station sees it immediately
    const res = await POSBridge.restaurant.updateKOTStatus(activeTableOrder.id, 'BILL_REQUESTED');
    const updatedOrder = res?.order || { ...activeTableOrder, status: 'BILL_REQUESTED' };
    setActiveTableOrder(updatedOrder);
    const updatedTable = { ...selectedTable, status: 'BILLING', activeKotStatus: 'BILL_REQUESTED' };
    setSelectedTable(updatedTable);
    await loadFloorData(true);

    // Open Guest Check / Pre-Bill slip for Waiter (with 1-click Proceed to Cashier Payment when opened on Cashier/Admin register)
    setGuestCheckPreview({ table: updatedTable, order: updatedOrder });
    showNotice(
      'info',
      `Bill generated for ${selectedTable.tableNumber}. Cashier register notified for settlement.`
    );
  };

  const handleMergeSelectedTable = async () => {
    if (!selectedTable || !mergeTargetId) return;
    const res = await POSBridge.restaurant.mergeTables(selectedTable.id, mergeTargetId);
    if (res?.success === false) {
      showNotice('error', res.error || 'Could not merge tables.');
      return;
    }
    setMergeTargetId('');
    setSelectedTable(null);
    setActiveTableOrder(null);
    setOrderItems([]);
    await loadFloorData(false);
    showNotice('success', 'Table bill transferred and merged cleanly.');
  };

  const printHtmlSlip = (elementId: string, title: string) => {
    const el = document.getElementById(elementId);
    if (!el) return;
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(`<!DOCTYPE html><html><head><title>${title}</title><style>
        @page { margin: 4mm; }
        body { font-family: "Courier New", Courier, monospace; color: #000; margin: 0; padding: 6px; font-size: 12px; }
      </style></head><body>${el.innerHTML}</body></html>`);
      doc.close();
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1200);
      }, 150);
    }
  };

  const calculateSubtotal = (itemsList: any[] = orderItems) => {
    return (itemsList || []).reduce(
      (acc, it) => acc + Number(it.totalCents ?? Number(it.unitPriceCents || 0) * Number(it.quantity || 1)),
      0
    );
  };

  const computeEstimatedGuestCheckTotals = (itemsList: any[]) => {
    const subtotalCents = calculateSubtotal(itemsList);
    const taxBp = Number(storeSettings?.defaultTaxRateBasisPoints || 0);
    const taxInclusive = Boolean(storeSettings?.taxInclusivePricing);
    const taxCents =
      taxBp > 0
        ? taxInclusive
          ? Math.round((subtotalCents * taxBp) / (10000 + taxBp))
          : Math.round((subtotalCents * taxBp) / 10000)
        : 0;
    const enabledCharges = Array.isArray(storeSettings?.posCharges)
      ? storeSettings.posCharges.filter((c: any) => c.enabled)
      : [];
    let chargesCents = 0;
    const chargeLines: Array<{ name: string; amountCents: number }> = [];
    for (const ch of enabledCharges) {
      const amt =
        ch.type === 'PERCENTAGE'
          ? Math.round((subtotalCents * Number(ch.value || 0)) / 10000)
          : Math.round(Number(ch.value || 0));
      if (amt > 0) {
        chargesCents += amt;
        chargeLines.push({ name: ch.name || 'Service Charge', amountCents: amt });
      }
    }
    const totalCents = subtotalCents + (taxInclusive ? 0 : taxCents) + chargesCents;
    return {
      subtotalCents,
      taxCents,
      taxName: storeSettings?.defaultTaxName || 'GST',
      taxInclusive,
      chargesCents,
      chargeLines,
      totalCents
    };
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'AVAILABLE':
        return { bg: 'rgba(16, 185, 129, 0.12)', border: 'rgba(16, 185, 129, 0.3)', text: '#10b981', label: 'AVAILABLE' };
      case 'OCCUPIED':
        return { bg: 'rgba(239, 68, 68, 0.12)', border: 'rgba(239, 68, 68, 0.35)', text: '#ef4444', label: 'OCCUPIED' };
      case 'BILLING':
        return { bg: 'rgba(6, 182, 212, 0.14)', border: 'rgba(6, 182, 212, 0.45)', text: '#06b6d4', label: 'BILL GENERATED' };
      case 'RESERVED':
        return { bg: 'rgba(168, 85, 247, 0.12)', border: 'rgba(168, 85, 247, 0.35)', text: '#a855f7', label: 'RESERVED' };
      default:
        return { bg: 'var(--bg-surface-elevated)', border: 'var(--border-subtle)', text: 'var(--text-muted)', label: status };
    }
  };

  const getKotStageBadge = (kotStatus?: string | null) => {
    switch (kotStatus) {
      case 'SENT_TO_KITCHEN':
        return { label: 'SENT TO CHEF', bg: 'rgba(245, 158, 11, 0.14)', color: 'var(--accent-amber)' };
      case 'PREPARING':
        return { label: 'CHEF COOKING', bg: 'rgba(245, 158, 11, 0.2)', color: '#f59e0b' };
      case 'READY_FOR_PICKUP':
        return { label: 'COOKED • READY!', bg: 'rgba(16, 185, 129, 0.2)', color: '#10b981' };
      case 'SERVED':
        return { label: 'FOOD SERVED', bg: 'rgba(99, 102, 241, 0.16)', color: 'var(--accent-indigo)' };
      case 'BILL_REQUESTED':
        return { label: 'AWAITING PAYMENT', bg: 'rgba(6, 182, 212, 0.18)', color: 'var(--accent-cyan)' };
      default:
        return null;
    }
  };

  const hasUnsentItemChanges = (() => {
    if (!activeTableOrder) return orderItems.length > 0;
    const saved = activeTableOrder.items || [];
    if (saved.length !== orderItems.length) return true;
    return orderItems.some((it) => {
      const match = saved.find((s: any) => s.productId === it.productId);
      return !match || Number(match.quantity) !== Number(it.quantity) || String(match.notes || '') !== String(it.notes || '');
    });
  })();

  const currentKotStatus = activeTableOrder?.status || selectedTable?.activeKotStatus || null;

  return (
    <div style={{ display: 'flex', height: '100%', width: '100%', backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)', overflow: 'hidden' }}>
      {/* 1. Main Floor & Tables Representation Pane */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '20px', gap: '14px', overflowY: 'auto' }}>
        {/* Top Header Bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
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
                Dine-In Floor, Kitchen KOT & Table Billing
              </h1>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                Operator: <span style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>{currentUser?.fullName || 'Staff'}</span> ({currentUser?.role || 'WAITER'})
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: '7px 10px', fontSize: '11px' }}
              onClick={() => setSoundEnabled((s) => !s)}
              title={soundEnabled ? 'Mute Kitchen Ready Alert Chime' : 'Unmute Kitchen Ready Alert Chime'}
            >
              {soundEnabled ? <Volume2 size={15} color="var(--accent-emerald)" /> : <VolumeX size={15} color="var(--text-muted)" />}
            </button>
            {isStandaloneWaiterStation && <ThemeSwitcher compact={true} />}
            <button
              type="button"
              className="btn-secondary"
              onClick={() => loadFloorData(false)}
              title="Refresh Floor Status"
            >
              Refresh Floor
            </button>
            {onBackToRegister && (
              <button
                type="button"
                className="btn-secondary"
                style={isStandaloneWaiterStation ? { color: 'var(--accent-rose)', borderColor: 'rgba(239, 68, 68, 0.35)' } : undefined}
                onClick={onBackToRegister}
              >
                {isStandaloneWaiterStation ? 'Lock / Sign Out' : 'Back to Cashier Register'}
              </button>
            )}
          </div>
        </div>

        {/* Targeted Waiter Notification Banner: Shows ONLY orders requested by THIS waiter that Chef marked Cooked! */}
        {myReadyPickupOrders.length > 0 && (
          <div style={{
            padding: '12px 16px',
            borderRadius: '10px',
            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(5, 150, 105, 0.1))',
            border: '2px solid #10b981',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#10b981', fontWeight: 800, fontSize: '13px' }}>
              <Bell size={16} />
              <span>
                Chef Finished Cooking ({myReadyPickupOrders.length}) Order{myReadyPickupOrders.length > 1 ? 's' : ''} Requested by You — Ready for Table Pickup!
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {myReadyPickupOrders.map((readyOrder) => (
                <div
                  key={readyOrder.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid rgba(16, 185, 129, 0.45)'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-primary)' }}>
                      {readyOrder.tableName} <span className="mono" style={{ fontSize: '11px', color: 'var(--accent-cyan)' }}>{readyOrder.kotNumber}</span>
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                      {(readyOrder.items || []).map((it: any) => `${it.quantity}x ${it.name}`).join(', ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    style={{
                      padding: '7px 12px',
                      borderRadius: '7px',
                      backgroundColor: '#10b981',
                      border: 'none',
                      color: '#ffffff',
                      fontSize: '11px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      whiteSpace: 'nowrap'
                    }}
                    onClick={() => handleMarkFoodServed(readyOrder)}
                  >
                    <CheckCircle size={13} />
                    <span>Mark Food Served</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {floorNotice && (
          <div style={{
            padding: '10px 14px',
            borderRadius: '8px',
            backgroundColor:
              floorNotice.type === 'error'
                ? 'rgba(239, 68, 68, 0.12)'
                : floorNotice.type === 'success'
                ? 'rgba(16, 185, 129, 0.12)'
                : 'rgba(6, 182, 212, 0.12)',
            border: `1px solid ${
              floorNotice.type === 'error'
                ? 'rgba(239, 68, 68, 0.35)'
                : floorNotice.type === 'success'
                ? 'rgba(16, 185, 129, 0.35)'
                : 'rgba(6, 182, 212, 0.35)'
            }`,
            color:
              floorNotice.type === 'error'
                ? 'var(--accent-rose)'
                : floorNotice.type === 'success'
                ? 'var(--accent-emerald)'
                : 'var(--accent-cyan)',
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
        <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '12px', flexWrap: 'wrap' }}>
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

        {/* Status Legend */}
        <div style={{ display: 'flex', gap: '16px', fontSize: '11px', color: 'var(--text-muted)', flexWrap: 'wrap' }}>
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
            <span>Bill Generated ({tables.filter((t) => t.status === 'BILLING').length})</span>
          </div>
        </div>

        {/* Interactive Floor Table Grid */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))',
          gap: '16px',
          flex: 1,
          alignContent: 'flex-start'
        }}>
          {currentFloorTables.map((table) => {
            const statusStyle = getStatusColor(table.status);
            const kotBadge = table.status !== 'AVAILABLE' ? getKotStageBadge(table.activeKotStatus) : null;
            const isSelected = selectedTable?.id === table.id;
            const isMyReadyTable =
              table.activeKotStatus === 'READY_FOR_PICKUP' &&
              myReadyPickupOrders.some((k) => k.tableId === table.id);

            return (
              <div
                key={table.id}
                onClick={() => handleTableClick(table)}
                style={{
                  backgroundColor: isSelected
                    ? 'rgba(99, 102, 241, 0.14)'
                    : isMyReadyTable
                    ? 'rgba(16, 185, 129, 0.08)'
                    : 'var(--bg-card)',
                  border: `2px solid ${
                    isSelected
                      ? 'var(--accent-indigo)'
                      : isMyReadyTable
                      ? '#10b981'
                      : statusStyle.border
                  }`,
                  borderRadius: '12px',
                  padding: '15px',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  minHeight: '152px',
                  position: 'relative',
                  boxShadow: isMyReadyTable ? '0 0 0 3px rgba(16, 185, 129, 0.18)' : undefined
                }}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '6px' }}>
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

                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
                    {table.seats} Seats {table.guestCount ? `• ${table.guestCount} Guests` : ''}
                  </div>

                  {kotBadge && (
                    <div style={{
                      marginTop: '8px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '3px 8px',
                      borderRadius: '6px',
                      backgroundColor: kotBadge.bg,
                      color: kotBadge.color,
                      fontSize: '10px',
                      fontWeight: 800
                    }}>
                      <ChefHat size={11} />
                      <span>{kotBadge.label}</span>
                    </div>
                  )}

                  {table.activeWaiterName && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--accent-cyan)', marginTop: '7px' }}>
                      <User size={12} />
                      <span>Waiter: {table.activeWaiterName}</span>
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
                    marginTop: '10px',
                    paddingTop: '8px',
                    borderTop: '1px solid var(--border-subtle)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                  }}>
                    <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Running Food:</span>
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

      {/* 2. Right Pane: Table Order Controller, Menu Catalog & Lifecycle Actions */}
      <div style={{
        width: '480px',
        backgroundColor: 'var(--bg-card)',
        borderLeft: '1px solid var(--border-subtle)',
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0
      }}>
        {selectedTable ? (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            {/* Selected Table Header */}
            <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)' }}>
                    {selectedTable.tableNumber}
                  </span>
                  {activeTableOrder?.kotNumber && (
                    <span className="mono" style={{ fontSize: '11px', fontWeight: 800, color: 'var(--accent-cyan)' }}>
                      {activeTableOrder.kotNumber}
                    </span>
                  )}
                  {currentKotStatus && getKotStageBadge(currentKotStatus) && (
                    <span style={{
                      fontSize: '9px',
                      fontWeight: 800,
                      padding: '2px 7px',
                      borderRadius: '8px',
                      backgroundColor: getKotStageBadge(currentKotStatus)!.bg,
                      color: getKotStageBadge(currentKotStatus)!.color
                    }}>
                      {getKotStageBadge(currentKotStatus)!.label}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  {activeTableOrder?.waiterName
                    ? `Waiter: ${activeTableOrder.waiterName}`
                    : `Taking order as ${currentUser?.fullName || 'Waiter'}`}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: 'var(--bg-surface-elevated)', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                  <Users size={12} color="var(--text-muted)" />
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={guestCount}
                    onChange={(e) => setGuestCount(Math.max(1, Number(e.target.value) || 1))}
                    style={{ width: '36px', background: 'transparent', border: 'none', color: 'var(--text-primary)', fontSize: '12px', fontWeight: 700, outline: 'none' }}
                    title="Number of Dining Guests"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTable(null)}
                  style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Prominent Stage Banner when Chef marked food READY_FOR_PICKUP */}
            {currentKotStatus === 'READY_FOR_PICKUP' && (
              <div style={{
                padding: '10px 16px',
                backgroundColor: 'rgba(16, 185, 129, 0.14)',
                borderBottom: '1px solid rgba(16, 185, 129, 0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px'
              }}>
                <div style={{ fontSize: '12px', fontWeight: 800, color: '#10b981', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Bell size={14} />
                  <span>Chef marked food Ready! Serve to {selectedTable.tableNumber}:</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleMarkFoodServed()}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    backgroundColor: '#10b981',
                    border: 'none',
                    color: '#fff',
                    fontSize: '11px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  Mark Food Served
                </button>
              </div>
            )}

            {/* Menu Browser (Search + Categories + Scrollable Menu Grid) */}
            <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
              <div style={{ position: 'relative', marginBottom: '8px' }}>
                <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="text"
                  placeholder="Search food & drinks to add to table..."
                  className="form-input"
                  style={{ paddingLeft: '32px', fontSize: '12px', height: '32px' }}
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                />
              </div>

              {categories.length > 1 && (
                <div style={{ display: 'flex', gap: '5px', overflowX: 'auto', paddingBottom: '6px', marginBottom: '6px' }}>
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('ALL')}
                    style={{
                      fontSize: '10px',
                      fontWeight: 700,
                      padding: '3px 9px',
                      borderRadius: '12px',
                      border: '1px solid var(--border-subtle)',
                      backgroundColor: selectedCategory === 'ALL' ? 'var(--accent-indigo)' : 'var(--bg-card)',
                      color: selectedCategory === 'ALL' ? '#fff' : 'var(--text-secondary)',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    All ({products.length})
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        padding: '3px 9px',
                        borderRadius: '12px',
                        border: '1px solid var(--border-subtle)',
                        backgroundColor: selectedCategory === cat ? 'var(--accent-indigo)' : 'var(--bg-card)',
                        color: selectedCategory === cat ? '#fff' : 'var(--text-secondary)',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}

              <div style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '6px',
                maxHeight: '155px',
                overflowY: 'auto',
                paddingRight: '2px'
              }}>
                {filteredProducts.length === 0 ? (
                  <div style={{ gridColumn: '1 / -1', fontSize: '11px', color: 'var(--text-muted)', textAlign: 'center', padding: '12px' }}>
                    No matching menu items found.
                  </div>
                ) : (
                  filteredProducts.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleAddItemToPunch(p)}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '7px 9px',
                        borderRadius: '7px',
                        backgroundColor: 'var(--bg-card)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                        cursor: 'pointer',
                        textAlign: 'left',
                        fontSize: '11px'
                      }}
                    >
                      <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        + {p.name}
                      </span>
                      <span className="mono" style={{ fontWeight: 800, color: 'var(--accent-cyan)', flexShrink: 0, fontSize: '10px' }}>
                        {Money.formatPKR(p.sellingPriceCents)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Table Order Items List */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                  Table Order Items ({orderItems.length})
                </span>
                {hasUnsentItemChanges && activeTableOrder && (
                  <span style={{ fontSize: '10px', fontWeight: 800, color: 'var(--accent-amber)' }}>
                    Unsent changes — click Send to Kitchen
                  </span>
                )}
              </div>

              {orderItems.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '28px 10px', color: 'var(--text-muted)', fontSize: '12px' }}>
                  Click menu items above to punch food for {selectedTable.tableNumber}, then send to Kitchen (Chef).
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {orderItems.map((item) => (
                    <div
                      key={item.productId}
                      style={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        padding: '9px 11px',
                        borderRadius: '8px',
                        border: '1px solid var(--border-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)' }}>
                            {item.name}
                          </div>
                          <div className="mono" style={{ fontSize: '11px', color: 'var(--accent-cyan)' }}>
                            {Money.formatPKR(item.unitPriceCents)} each
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', backgroundColor: 'var(--bg-card)', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}>
                            <button
                              type="button"
                              onClick={() => handleUpdateQty(item.productId, -1)}
                              style={{ background: 'none', border: 'none', color: 'var(--text-primary)', padding: '2px 8px', cursor: 'pointer', fontWeight: 800 }}
                            >
                              -
                            </button>
                            <span className="mono" style={{ padding: '0 6px', fontSize: '12px', fontWeight: 800 }}>
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleUpdateQty(item.productId, 1)}
                              style={{ background: 'none', border: 'none', color: 'var(--text-primary)', padding: '2px 8px', cursor: 'pointer', fontWeight: 800 }}
                            >
                              +
                            </button>
                          </div>

                          <div className="mono" style={{ width: '74px', textAlign: 'right', fontSize: '12px', fontWeight: 800 }}>
                            {Money.formatPKR(item.totalCents || item.unitPriceCents * item.quantity)}
                          </div>
                        </div>
                      </div>

                      <input
                        type="text"
                        placeholder="Item kitchen note (e.g. Less spicy, extra raita)..."
                        value={item.notes || ''}
                        onChange={(e) => handleUpdateItemNote(item.productId, e.target.value)}
                        style={{
                          width: '100%',
                          fontSize: '11px',
                          padding: '4px 8px',
                          borderRadius: '5px',
                          border: '1px solid var(--border-subtle)',
                          backgroundColor: 'var(--bg-card)',
                          color: 'var(--text-secondary)',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* General Kitchen Notes */}
            <div style={{ padding: '0 16px 10px 16px' }}>
              <input
                type="text"
                placeholder="Order note for Chef: e.g. Serve starter first, VIP table"
                className="form-input"
                style={{ fontSize: '11px', height: '32px' }}
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
              />
            </div>

            {/* Bottom Lifecycle Controls: 1. Send to Kitchen -> 2. Mark Served -> 3. Generate Bill -> 4. Pay Bill */}
            <div style={{
              padding: '14px 16px',
              borderTop: '1px solid var(--border-subtle)',
              backgroundColor: 'var(--bg-surface-elevated)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-secondary)' }}>Food Subtotal</span>
                <span className="mono" style={{ fontSize: '19px', fontWeight: 900, color: 'var(--accent-cyan)' }}>
                  {Money.formatPKR(calculateSubtotal())}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                {/* Step 1: Send to Kitchen (Chef) */}
                <button
                  type="button"
                  className="btn-primary"
                  style={{ padding: '10px', fontSize: '12px', fontWeight: 800 }}
                  onClick={handleSendKOT}
                  disabled={orderItems.length === 0 || (!hasUnsentItemChanges && Boolean(activeTableOrder) && !orderNotes.trim())}
                >
                  <Send size={14} />
                  <span>{activeTableOrder ? 'Send Add-on KOT' : 'Send to Kitchen'}</span>
                </button>

                {/* Step 2: Mark Food Served */}
                {activeTableOrder && ['SENT_TO_KITCHEN', 'PREPARING', 'READY_FOR_PICKUP'].includes(currentKotStatus || '') ? (
                  <button
                    type="button"
                    onClick={() => handleMarkFoodServed()}
                    style={{
                      padding: '10px',
                      fontSize: '12px',
                      fontWeight: 800,
                      borderRadius: '8px',
                      border: '1px solid #059669',
                      backgroundColor: currentKotStatus === 'READY_FOR_PICKUP' ? '#10b981' : 'rgba(16, 185, 129, 0.14)',
                      color: currentKotStatus === 'READY_FOR_PICKUP' ? '#ffffff' : '#10b981',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px'
                    }}
                  >
                    <CheckCircle size={14} />
                    <span>Mark Food Served</span>
                  </button>
                ) : (
                  /* Step 3: Waiter Generates Table Bill (Guest Check + Cashier Notification) */
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{
                      padding: '10px',
                      fontSize: '12px',
                      fontWeight: 800,
                      borderColor: 'rgba(6, 182, 212, 0.45)',
                      color: 'var(--accent-cyan)'
                    }}
                    onClick={handleGenerateGuestBill}
                    disabled={!activeTableOrder || hasUnsentItemChanges}
                  >
                    <Receipt size={14} />
                    <span>{selectedTable.status === 'BILLING' ? 'View / Print Bill' : 'Generate Table Bill'}</span>
                  </button>
                )}
              </div>

              {/* Allow Generating Bill even if status wasn't clicked to SERVED yet, once order is active */}
              {activeTableOrder && ['SENT_TO_KITCHEN', 'PREPARING', 'READY_FOR_PICKUP'].includes(currentKotStatus || '') && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ width: '100%', padding: '8px', fontSize: '11px', fontWeight: 700 }}
                  onClick={handleGenerateGuestBill}
                  disabled={hasUnsentItemChanges}
                >
                  <Receipt size={13} />
                  <span>Generate Table Bill & Notify Cashier</span>
                </button>
              )}

              {/* Step 4 (Cashier / Admin Station): Load Table into Cashier Register to Take Payment */}
              {onSelectTableForBilling && activeTableOrder && (
                <button
                  type="button"
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    background: 'linear-gradient(135deg, #10b981, #059669)',
                    border: '1px solid #059669',
                    color: '#ffffff',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px'
                  }}
                  onClick={() => onSelectTableForBilling(selectedTable, activeTableOrder)}
                >
                  <CreditCard size={14} />
                  <span>Settle & Pay Table Bill at Cashier ({selectedTable.tableNumber})</span>
                </button>
              )}

              {/* Merge / Transfer Table Option */}
              {(selectedTable.status === 'OCCUPIED' || selectedTable.status === 'BILLING') &&
                tables.filter((t) => t.id !== selectedTable.id).length > 0 && (
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <select
                      className="form-select"
                      style={{ fontSize: '11px', height: '30px', flex: 1 }}
                      value={mergeTargetId}
                      onChange={(e) => setMergeTargetId(e.target.value)}
                    >
                      <option value="">Transfer / Merge Table Bill to...</option>
                      {tables
                        .filter((t) => t.id !== selectedTable.id)
                        .map((t) => (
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
                      Transfer
                    </button>
                  </div>
                )}
            </div>
          </div>
        ) : (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '30px', textAlign: 'center', color: 'var(--text-muted)' }}>
            <Utensils size={42} style={{ opacity: 0.3, marginBottom: '12px' }} />
            <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--text-secondary)', marginBottom: '6px' }}>
              Select a Dining Table
            </div>
            <div style={{ fontSize: '12px', maxWidth: '280px', lineHeight: 1.5 }}>
              1. Click a table and add food items to send a KOT to the Chef.<br />
              2. Receive an instant alert when the Chef marks your order cooked.<br />
              3. Mark food served, then generate the table bill for payment.
            </div>
          </div>
        )}
      </div>

      {/* 3. KOT Kitchen Ticket Printout Preview Modal */}
      {printedKOT && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '370px', textAlign: 'center' }}>
            <div
              id="kot-slip-printable"
              style={{
                backgroundColor: '#ffffff',
                color: '#000000',
                fontFamily: 'Courier New, Courier, monospace',
                padding: '16px',
                borderRadius: '6px',
                fontSize: '12px',
                lineHeight: '1.45',
                textAlign: 'left'
              }}
            >
              <div style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '14px', borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '8px' }}>
                KITCHEN ORDER TICKET<br />
                KOT {printedKOT.kotNumber}<br />
                DINE-IN • {printedKOT.tableName}<br />
                WAITER: {printedKOT.waiterName}
              </div>

              <div style={{ marginBottom: '10px' }}>
                {(printedKOT.items || []).map((it: any, idx: number) => (
                  <div key={idx} style={{ marginBottom: '5px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 'bold' }}>
                        {it.name} {Number(it.newlyAddedQty || 0) > 0 ? `(+${it.newlyAddedQty} NEW)` : ''}
                      </span>
                      <span style={{ fontWeight: 'bold' }}>x{it.quantity}</span>
                    </div>
                    {it.notes && <div style={{ fontSize: '11px', fontStyle: 'italic' }}>  * {it.notes}</div>}
                  </div>
                ))}
              </div>

              {printedKOT.notes && (
                <div style={{ fontSize: '11px', fontStyle: 'italic', marginBottom: '8px', borderTop: '1px dotted #888', paddingTop: '4px' }}>
                  Chef Note: {printedKOT.notes}
                </div>
              )}

              <div style={{ textAlign: 'center', fontSize: '11px', borderTop: '1px dashed #000', paddingTop: '6px' }}>
                Sent: {new Date(printedKOT.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', marginTop: '14px' }}>
              <button
                type="button"
                className="btn-secondary"
                style={{ flex: 1, padding: '9px' }}
                onClick={() => printHtmlSlip('kot-slip-printable', `KOT ${printedKOT.kotNumber}`)}
              >
                <Printer size={14} />
                <span>Print KOT</span>
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ flex: 1, padding: '9px' }}
                onClick={() => setPrintedKOT(null)}
              >
                <CheckCircle size={14} />
                <span>Done</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Waiter Generated Guest Check / Pre-Bill Modal */}
      {guestCheckPreview && (() => {
        const est = computeEstimatedGuestCheckTotals(guestCheckPreview.order.items || []);
        return (
          <div className="modal-overlay">
            <div className="modal-content" style={{ maxWidth: '400px' }}>
              <div
                id="guest-check-printable"
                style={{
                  backgroundColor: '#ffffff',
                  color: '#0f172a',
                  fontFamily: 'Courier New, Courier, monospace',
                  padding: '18px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  lineHeight: 1.45
                }}
              >
                <div style={{ textAlign: 'center', borderBottom: '1px dashed #0f172a', paddingBottom: '8px', marginBottom: '8px' }}>
                  <div style={{ fontWeight: 900, fontSize: '15px' }}>
                    {storeSettings?.receiptHeader || storeSettings?.name || 'RESTAURANT GUEST CHECK'}
                  </div>
                  <div style={{ fontWeight: 800, fontSize: '12px', marginTop: '2px' }}>
                    TABLE BILL (PROFORMA / UNPAID)
                  </div>
                  <div style={{ fontSize: '12px', marginTop: '4px' }}>
                    <strong>DINE-IN • {guestCheckPreview.table.tableNumber}</strong>
                  </div>
                  <div style={{ fontSize: '11px' }}>
                    Waiter: {guestCheckPreview.order.waiterName || 'Staff'} • Ref: {guestCheckPreview.order.kotNumber}
                  </div>
                  <div style={{ fontSize: '11px' }}>
                    Date: {new Date().toLocaleString()}
                  </div>
                </div>

                <div style={{ borderBottom: '1px dashed #0f172a', paddingBottom: '8px', marginBottom: '8px' }}>
                  {(guestCheckPreview.order.items || []).map((it: any, i: number) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span>{it.quantity}x {it.name}</span>
                      <span>{Money.formatPKR(it.totalCents || it.unitPriceCents * it.quantity)}</span>
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                  <span>Subtotal:</span>
                  <span>{Money.formatPKR(est.subtotalCents)}</span>
                </div>
                {est.taxCents > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
                    <span>{est.taxName}{est.taxInclusive ? ' (Incl.)' : ''}:</span>
                    <span>{Money.formatPKR(est.taxCents)}</span>
                  </div>
                )}
                {est.chargeLines.map((cl, idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
                    <span>{cl.name}:</span>
                    <span>{Money.formatPKR(cl.amountCents)}</span>
                  </div>
                ))}
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontWeight: 900,
                  fontSize: '14px',
                  borderTop: '1px dashed #0f172a',
                  marginTop: '6px',
                  paddingTop: '6px'
                }}>
                  <span>AMOUNT DUE:</span>
                  <span>{Money.formatPKR(est.totalCents)}</span>
                </div>
                <div style={{ textAlign: 'center', fontSize: '11px', marginTop: '10px', borderTop: '1px dotted #64748b', paddingTop: '6px' }}>
                  Sent to Cashier Register for Payment Settlement
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px', marginTop: '14px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ flex: 1, padding: '9px' }}
                  onClick={() => printHtmlSlip('guest-check-printable', `Guest Check ${guestCheckPreview.table.tableNumber}`)}
                >
                  <Printer size={14} />
                  <span>Print Table Bill</span>
                </button>
                {onSelectTableForBilling && (
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ flex: 1, padding: '9px' }}
                    onClick={() => {
                      const { table, order } = guestCheckPreview;
                      setGuestCheckPreview(null);
                      onSelectTableForBilling(table, order);
                    }}
                  >
                    <CreditCard size={14} />
                    <span>Pay Now</span>
                  </button>
                )}
                <button
                  type="button"
                  className={onSelectTableForBilling ? 'btn-secondary' : 'btn-primary'}
                  style={{ padding: '9px 14px' }}
                  onClick={() => setGuestCheckPreview(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

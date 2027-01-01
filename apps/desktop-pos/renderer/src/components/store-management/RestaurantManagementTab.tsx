import React, { useState, useEffect } from 'react';
import { Utensils, Plus, Edit, Trash2, Layers, CheckCircle, Clock, ChefHat, X, Save } from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';

export const RestaurantManagementTab: React.FC = () => {
  const [activeSubTab, setActiveSubTab] = useState<'TABLES' | 'FLOORS' | 'KITCHEN_QUEUE' | 'KOT_HISTORY'>('TABLES');
  const [floors, setFloors] = useState<any[]>([]);
  const [tables, setTables] = useState<any[]>([]);
  const [kotQueue, setKotQueue] = useState<any[]>([]);
  const [kotHistory, setKotHistory] = useState<any[]>([]);

  // Add / Edit Table Modal
  const [isTableModalOpen, setIsTableModalOpen] = useState(false);
  const [editingTable, setEditingTable] = useState<any | null>(null);
  const [tableNumber, setTableNumber] = useState('');
  const [tableFloorId, setTableFloorId] = useState('');
  const [seats, setSeats] = useState<number>(4);

  // Add Floor Modal
  const [isFloorModalOpen, setIsFloorModalOpen] = useState(false);
  const [floorName, setFloorName] = useState('');
  const [pendingDeleteTableId, setPendingDeleteTableId] = useState<string | null>(null);
  const [pendingDeleteFloorId, setPendingDeleteFloorId] = useState<string | null>(null);

  const loadData = async () => {
    const [flrs, tbls, queue, history] = await Promise.all([
      POSBridge.restaurant.getFloors(),
      POSBridge.restaurant.getTables(),
      POSBridge.restaurant.getKOTQueue(),
      POSBridge.restaurant.getKOTHistory()
    ]);
    setFloors(flrs);
    setTables(tbls);
    setKotQueue(queue);
    setKotHistory(history);
    if (flrs.length > 0 && !tableFloorId) {
      setTableFloorId(flrs[0].id);
    }
  };

  useEffect(() => {
    loadData();
    window.addEventListener('billmate:sync-replicated', loadData);
    return () => window.removeEventListener('billmate:sync-replicated', loadData);
  }, [activeSubTab]);

  const handleOpenAddTable = () => {
    setEditingTable(null);
    setTableNumber(`Table ${tables.length + 1 < 10 ? '0' : ''}${tables.length + 1}`);
    setSeats(4);
    setTableFloorId(floors[0]?.id || 'floor_ground');
    setIsTableModalOpen(true);
  };

  const handleOpenEditTable = (tbl: any) => {
    setEditingTable(tbl);
    setTableNumber(tbl.tableNumber);
    setSeats(tbl.seats);
    setTableFloorId(tbl.floorId);
    setIsTableModalOpen(true);
  };

  const handleSaveTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tableNumber.trim()) return;

    await POSBridge.restaurant.saveTable({
      id: editingTable?.id,
      tableNumber: tableNumber.trim(),
      seats: Number(seats),
      floorId: tableFloorId
    });

    setIsTableModalOpen(false);
    loadData();
  };

  const handleDeleteTable = async (id: string) => {
    await POSBridge.restaurant.deleteTable(id);
    setPendingDeleteTableId(null);
    loadData();
  };

  const handleDeleteFloor = async (id: string) => {
    await POSBridge.restaurant.deleteFloor(id);
    setPendingDeleteFloorId(null);
    loadData();
  };

  const handleSaveFloor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!floorName.trim()) return;

    await POSBridge.restaurant.saveFloor({
      name: floorName.trim()
    });

    setFloorName('');
    setIsFloorModalOpen(false);
    loadData();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '16px' }}>
      
      {/* Sub-Tabs Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          {[
            { id: 'TABLES', label: 'Tables & Seating' },
            { id: 'FLOORS', label: 'Floors & Dining Areas' },
            { id: 'KITCHEN_QUEUE', label: 'Live Kitchen Queue (KDS)' },
            { id: 'KOT_HISTORY', label: 'KOT Audit History' }
          ].map((tab) => {
            const isActive = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={isActive ? 'btn-primary' : 'btn-secondary'}
                style={{ padding: '8px 16px', fontSize: '12px' }}
                onClick={() => setActiveSubTab(tab.id as any)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {activeSubTab === 'TABLES' && (
          <button type="button" className="btn-primary" onClick={handleOpenAddTable}>
            <Plus size={14} /> <span>Add Dining Table</span>
          </button>
        )}

        {activeSubTab === 'FLOORS' && (
          <button type="button" className="btn-primary" onClick={() => setIsFloorModalOpen(true)}>
            <Plus size={14} /> <span>Add Floor Section</span>
          </button>
        )}
      </div>

      {/* 1. TABLES & SEATING TAB */}
      {activeSubTab === 'TABLES' && (
        <div style={{ flex: 1, overflowY: 'auto', backgroundColor: 'var(--bg-card)', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
          <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>
                <th style={{ textAlign: 'left', padding: '12px 14px' }}>Table Identifier</th>
                <th style={{ textAlign: 'left', padding: '12px 14px' }}>Floor / Area</th>
                <th style={{ textAlign: 'center', padding: '12px 14px' }}>Seating Capacity</th>
                <th style={{ textAlign: 'center', padding: '12px 14px' }}>Current Status</th>
                <th style={{ textAlign: 'right', padding: '12px 14px' }}>Active Order Bill</th>
                <th style={{ textAlign: 'center', padding: '12px 14px' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tables.map((t) => {
                const floor = floors.find((f) => f.id === t.floorId);
                return (
                  <tr key={t.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '12px 14px', fontWeight: 700, color: 'var(--text-primary)' }}>
                      {t.tableNumber}
                    </td>
                    <td style={{ padding: '12px 14px', color: 'var(--text-secondary)' }}>
                      {floor?.name || 'Main Hall'}
                    </td>
                    <td style={{ textAlign: 'center', padding: '12px 14px' }} className="mono">
                      {t.seats} Persons
                    </td>
                    <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                      <span className={`badge ${t.status === 'AVAILABLE' ? 'badge-completed' : t.status === 'OCCUPIED' ? 'badge-danger' : 'badge-cyan'}`}>
                        {t.status}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right', padding: '12px 14px', fontWeight: 700 }} className="mono">
                      {t.currentSubtotalCents > 0 ? Money.formatPKR(t.currentSubtotalCents) : '—'}
                    </td>
                    <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'center', gap: '8px' }}>
                        <button type="button" className="btn-secondary" style={{ padding: '4px 8px', fontSize: '11px' }} onClick={() => handleOpenEditTable(t)}>
                          <Edit size={12} /> Edit
                        </button>
                        {pendingDeleteTableId === t.id ? (
                          <>
                            <button
                              type="button"
                              className="btn-danger"
                              style={{ padding: '4px 8px', fontSize: '11px' }}
                              onClick={() => handleDeleteTable(t.id)}
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: '4px 8px', fontSize: '11px' }}
                              onClick={() => setPendingDeleteTableId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '4px 8px', fontSize: '11px', color: '#ef4444' }}
                            onClick={() => setPendingDeleteTableId(t.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 2. FLOORS TAB */}
      {activeSubTab === 'FLOORS' && (
        <div style={{ flex: 1, overflowY: 'auto', backgroundColor: 'var(--bg-card)', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
          <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>
                <th style={{ textAlign: 'left', padding: '12px 14px' }}>Floor Name</th>
                <th style={{ textAlign: 'center', padding: '12px 14px' }}>Table Count</th>
                <th style={{ textAlign: 'center', padding: '12px 14px' }}>Total Seats</th>
                <th style={{ textAlign: 'center', padding: '12px 14px' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {floors.map((f) => {
                const floorTables = tables.filter((t) => t.floorId === f.id);
                const totalSeats = floorTables.reduce((s, t) => s + t.seats, 0);
                return (
                  <tr key={f.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '12px 14px', fontWeight: 700, color: 'var(--text-primary)' }}>
                      {f.name}
                    </td>
                    <td style={{ textAlign: 'center', padding: '12px 14px' }} className="mono">
                      {floorTables.length} Tables
                    </td>
                    <td style={{ textAlign: 'center', padding: '12px 14px' }} className="mono">
                      {totalSeats} Seats
                    </td>
                    <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                      {floors.length > 1 ? (
                        pendingDeleteFloorId === f.id ? (
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            <button
                              type="button"
                              className="btn-danger"
                              style={{ padding: '4px 8px', fontSize: '11px' }}
                              onClick={() => handleDeleteFloor(f.id)}
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: '4px 8px', fontSize: '11px' }}
                              onClick={() => setPendingDeleteFloorId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ padding: '4px 8px', fontSize: '11px', color: '#ef4444' }}
                            onClick={() => setPendingDeleteFloorId(f.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        )
                      ) : (
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Primary</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 3. LIVE KITCHEN QUEUE */}
      {activeSubTab === 'KITCHEN_QUEUE' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '16px', overflowY: 'auto' }}>
          {kotQueue.map((kot) => (
            <div key={kot.id} style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '8px', marginBottom: '10px' }}>
                <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--accent-cyan)' }}>
                  KOT {kot.kotNumber} — {kot.tableName}
                </div>
                <span className={`badge ${kot.status === 'READY_FOR_PICKUP' ? 'badge-completed' : kot.status === 'PREPARING' ? 'badge-pending' : 'badge-danger'}`}>
                  {kot.status}
                </span>
              </div>

              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '10px' }}>
                Waiter: <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{kot.waiterName}</span> | Time: {new Date(kot.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {kot.items.map((it: any, idx: number) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', backgroundColor: 'var(--bg-surface-elevated)', padding: '6px 10px', borderRadius: '6px' }}>
                    <span style={{ fontWeight: 700 }}>{it.name}</span>
                    <span className="mono" style={{ fontWeight: 800, color: 'var(--accent-indigo)' }}>×{it.quantity}</span>
                  </div>
                ))}
              </div>

              {kot.notes && (
                <div style={{ marginTop: '10px', fontSize: '11px', color: '#f59e0b', backgroundColor: 'rgba(245, 158, 11, 0.1)', padding: '6px 8px', borderRadius: '4px' }}>
                  Note: {kot.notes}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 4. KOT AUDIT HISTORY */}
      {activeSubTab === 'KOT_HISTORY' && (
        <div style={{ flex: 1, overflowY: 'auto', backgroundColor: 'var(--bg-card)', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
          <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>
                <th style={{ textAlign: 'left', padding: '12px 14px' }}>KOT #</th>
                <th style={{ textAlign: 'left', padding: '12px 14px' }}>Table</th>
                <th style={{ textAlign: 'left', padding: '12px 14px' }}>Waiter</th>
                <th style={{ textAlign: 'center', padding: '12px 14px' }}>Item Count</th>
                <th style={{ textAlign: 'right', padding: '12px 14px' }}>Subtotal</th>
                <th style={{ textAlign: 'center', padding: '12px 14px' }}>Status</th>
                <th style={{ textAlign: 'center', padding: '12px 14px' }}>Time</th>
              </tr>
            </thead>
            <tbody>
              {kotHistory.map((k) => (
                <tr key={k.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  <td style={{ padding: '12px 14px', fontWeight: 700 }} className="mono">{k.kotNumber}</td>
                  <td style={{ padding: '12px 14px', fontWeight: 600 }}>{k.tableName}</td>
                  <td style={{ padding: '12px 14px', color: 'var(--text-secondary)' }}>{k.waiterName}</td>
                  <td style={{ textAlign: 'center', padding: '12px 14px' }}>{k.items.length} items</td>
                  <td style={{ textAlign: 'right', padding: '12px 14px', fontWeight: 700 }} className="mono">{Money.formatPKR(k.subtotalCents)}</td>
                  <td style={{ textAlign: 'center', padding: '12px 14px' }}>
                    <span className={`badge ${['COMPLETED', 'SETTLED', 'SERVED'].includes(k.status) ? 'badge-completed' : 'badge-cyan'}`}>
                      {k.status}
                    </span>
                  </td>
                  <td style={{ textAlign: 'center', padding: '12px 14px', color: 'var(--text-muted)' }}>{new Date(k.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add / Edit Table Modal */}
      {isTableModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '420px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Utensils size={17} color="var(--accent-cyan)" />
                <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  {editingTable ? 'Edit Table Configuration' : 'Add New Dining Table'}
                </h2>
              </div>
              <button onClick={() => setIsTableModalOpen(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveTable} className="modal-body">
              <div className="form-group">
                <label className="form-label">Table Number / Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Table 08 or VIP 01"
                  className="form-input"
                  value={tableNumber}
                  onChange={(e) => setTableNumber(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="form-group">
                <label className="form-label">Floor / Dining Section *</label>
                <select
                  className="form-select"
                  value={tableFloorId}
                  onChange={(e) => setTableFloorId(e.target.value)}
                >
                  {floors.map((f) => (
                    <option key={f.id} value={f.id}>{f.name}</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Seating Capacity *</label>
                <input
                  type="number"
                  min="1"
                  max="50"
                  required
                  className="form-input mono"
                  value={seats}
                  onChange={(e) => setSeats(Number(e.target.value))}
                />
              </div>

              <div className="modal-footer" style={{ marginTop: '16px', padding: '0' }}>
                <button type="button" className="btn-secondary" onClick={() => setIsTableModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" style={{ padding: '8px 20px', fontWeight: 700 }}>
                  <Save size={14} /> <span>Save Table</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Floor Modal */}
      {isFloorModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '400px' }}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Layers size={17} color="var(--accent-cyan)" />
                <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  Add Floor / Dining Area
                </h2>
              </div>
              <button onClick={() => setIsFloorModalOpen(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveFloor} className="modal-body">
              <div className="form-group">
                <label className="form-label">Floor / Section Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 2nd Floor Family Hall or Outdoor Patio"
                  className="form-input"
                  value={floorName}
                  onChange={(e) => setFloorName(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="modal-footer" style={{ marginTop: '16px', padding: '0' }}>
                <button type="button" className="btn-secondary" onClick={() => setIsFloorModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" style={{ padding: '8px 20px', fontWeight: 700 }}>
                  <Save size={14} /> <span>Create Floor</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

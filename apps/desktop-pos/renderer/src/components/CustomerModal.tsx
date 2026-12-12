import React, { useState, useEffect } from 'react';
import { Users, Search, User, X, Plus, Check } from 'lucide-react';
import { POSBridge } from '../api/pos-bridge.ts';

interface CustomerModalProps {
  onSelectCustomer: (customer: any | null) => void;
  onClose: () => void;
}

export const CustomerModal: React.FC<CustomerModalProps> = ({
  onSelectCustomer,
  onClose
}) => {
  const [query, setQuery] = useState('');
  const [customers, setCustomers] = useState<any[]>([]);

  useEffect(() => {
    POSBridge.customers.search(query).then((res) => setCustomers(res));
  }, [query]);

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '520px' }}>
        
        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Users size={18} color="var(--accent-cyan)" />
            <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
              Customer Directory
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {/* Search Box */}
          <div style={{ position: 'relative', marginBottom: '14px' }}>
            <Search size={15} color="var(--text-muted)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              placeholder="Search customer by name, phone or CNIC..."
              className="form-input"
              style={{ paddingLeft: '36px' }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '300px', overflowY: 'auto' }}>
            
            {/* Walk-in Customer Option */}
            <div
              style={{
                padding: '12px 14px',
                backgroundColor: 'var(--bg-card)',
                borderRadius: '8px',
                border: '1px solid var(--border-subtle)',
                cursor: 'pointer',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                transition: 'all 0.15s ease'
              }}
              onClick={() => {
                onSelectCustomer(null);
                onClose();
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '50%',
                  backgroundColor: 'var(--bg-surface-elevated)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--text-muted)'
                }}>
                  <User size={16} />
                </div>
                <div>
                  <div style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '12px' }}>Walk-in Guest</div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Default standard cash / card sale</div>
                </div>
              </div>
              <button type="button" className="btn-secondary" style={{ padding: '4px 10px', fontSize: '11px' }}>
                Select
              </button>
            </div>

            {/* Customers List */}
            {customers.map((c) => (
              <div
                key={c.id}
                style={{
                  padding: '12px 14px',
                  backgroundColor: 'var(--bg-card)',
                  borderRadius: '8px',
                  border: '1px solid var(--border-subtle)',
                  cursor: 'pointer',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  transition: 'all 0.15s ease'
                }}
                onClick={() => {
                  onSelectCustomer(c);
                  onClose();
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '50%',
                    backgroundColor: 'rgba(99, 102, 241, 0.15)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--accent-indigo)',
                    fontWeight: 700,
                    fontSize: '12px'
                  }}>
                    {c.name[0]}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '12px' }}>{c.name}</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      Phone: <span className="mono">{c.phone}</span> {c.cnic ? `| CNIC: ${c.cnic}` : ''}
                    </div>
                  </div>
                </div>
                <button type="button" className="btn-primary" style={{ padding: '4px 10px', fontSize: '11px' }}>
                  Select
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

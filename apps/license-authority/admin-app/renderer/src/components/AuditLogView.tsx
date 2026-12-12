import React, { useState } from 'react';

interface AuditLogViewProps {
  auditLogs: any[];
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({ auditLogs }) => {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const filtered = auditLogs.filter((log) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      String(log.eventType || '').toLowerCase().includes(q) ||
      String(log.actor || '').toLowerCase().includes(q) ||
      String(log.licenseId || '').toLowerCase().includes(q) ||
      String(log.deviceId || '').toLowerCase().includes(q) ||
      JSON.stringify(log.details || {}).toLowerCase().includes(q)
    );
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const slice = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', gap: '12px', flexWrap: 'wrap' }}>
        <div style={{ color: 'var(--text-secondary)', fontSize: '12px' }}>
          Append-only authority audit stream recording every cryptographic signature, device registration, deactivation, and administrative action.
        </div>
        <input
          type="text"
          className="form-input"
          style={{ width: '280px' }}
          placeholder="Filter by event, actor, license or device..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Event Type</th>
              <th>Actor</th>
              <th>License ID</th>
              <th>Device ID</th>
              <th>Payload Details</th>
            </tr>
          </thead>
          <tbody>
            {slice.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '32px' }}>
                  No audit log events matching filter.
                </td>
              </tr>
            ) : (
              slice.map((log) => (
                <tr key={log.id}>
                  <td className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    {new Date(log.timestamp).toLocaleString()}
                  </td>
                  <td style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                    {log.eventType}
                  </td>
                  <td className="mono" style={{ fontSize: '11px' }}>{log.actor}</td>
                  <td className="mono" style={{ fontSize: '10px' }}>{log.licenseId || '—'}</td>
                  <td className="mono" style={{ fontSize: '10px' }}>{log.deviceId || '—'}</td>
                  <td className="mono" style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>
                    {log.details ? JSON.stringify(log.details) : '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', fontSize: '12px', color: 'var(--text-secondary)' }}>
          <span>Showing {(currentPage - 1) * pageSize + 1}–{Math.min(filtered.length, currentPage * pageSize)} of {filtered.length} events</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button className="btn btn-secondary" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Prev</button>
            <button className="btn btn-secondary" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>Next</button>
          </div>
        </div>
      )}
    </div>
  );
};

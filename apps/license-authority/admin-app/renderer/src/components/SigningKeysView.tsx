import React, { useState } from 'react';
import { X } from 'lucide-react';

interface SigningKeysViewProps {
  keys: any[];
  onRotateKey: (newKid: string) => void;
}

export const SigningKeysView: React.FC<SigningKeysViewProps> = ({
  keys,
  onRotateKey
}) => {
  const [showRotateModal, setShowRotateModal] = useState(false);
  const [newKid, setNewKid] = useState(`bmt_key_${new Date().getFullYear() + 1}_01`);

  const handleRotate = () => {
    onRotateKey(newKid);
    setShowRotateModal(false);
  };

  return (
    <div>
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '20px',
        padding: '16px 20px',
        backgroundColor: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '8px'
      }}>
        <div>
          <h3 style={{ fontSize: '14px', fontWeight: 700, marginBottom: '4px' }}>
            Ed25519 Asymmetric Signing Key Registry
          </h3>
          <div style={{ color: 'var(--text-secondary)', fontSize: '11px' }}>
            Private keys are generated in server isolation and never transmitted to client UI or POS applications. Public keys are embedded into Desktop POS for offline verification.
          </div>
        </div>

        <button className="btn btn-primary" onClick={() => setShowRotateModal(true)}>
          Rotate Signing Key
        </button>
      </div>

      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Key ID (kid)</th>
              <th>Status</th>
              <th>Algorithm</th>
              <th>Public Key (Base64URL)</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.kid}>
                <td className="mono" style={{ fontWeight: 700, color: 'var(--accent-primary)' }}>
                  {k.kid}
                </td>
                <td>
                  <span className={`badge ${k.status === 'ACTIVE' ? 'badge-active' : 'badge-expired'}`}>
                    {k.status}
                  </span>
                </td>
                <td className="mono">Ed25519 (RFC 8032)</td>
                <td className="mono" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                  {k.publicKeyBase64Url}
                </td>
                <td>
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    {k.status === 'ACTIVE' ? 'Currently Signing' : 'Verification Only'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showRotateModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ width: '450px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '14px', fontWeight: 700 }}>Provision New Signing Key</h3>
              <button
                onClick={() => setShowRotateModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
                Rotating provisions a new Ed25519 private key for signing future licenses. Existing active keys transition to <code>RETIRING</code> status so all previously issued customer licenses remain valid.
              </div>

              <div className="form-group">
                <label className="form-label">New Key Identifier (KID)</label>
                <input
                  type="text"
                  className="form-input mono"
                  value={newKid}
                  onChange={(e) => setNewKid(e.target.value)}
                />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setShowRotateModal(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={handleRotate}>
                Generate & Activate Key
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

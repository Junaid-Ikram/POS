/**
 * Standalone, zero-dependency Public Anti-Forgery Invoice Verification Web Page
 * served directly by Billmate License Authority (`GET /verify-invoice`).
 *
 * When a customer or auditor scans the QR code on an A4/A5 signed paper invoice
 * (`/verify-invoice#BMV1.<payload>.<sig>` or `?seal=SIG-...&inv=INV-...`), this page
 * immediately calls `POST /api/v1/public/verify-invoice` to perform real server-side
 * Ed25519 signature + store key registry + Authority key-certificate verification,
 * exposing any AI image generation, Photoshop, or amount/serial tampering instantly.
 */
export function buildPublicInvoiceVerifierHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Billmate Official Anti-Forgery Invoice Verification</title>
  <style>
    :root {
      --bg: #f1f5f9;
      --card: #ffffff;
      --text: #0f172a;
      --muted: #64748b;
      --border: #e2e8f0;
      --blue: #1e40af;
      --green: #059669;
      --red: #dc2626;
      --amber: #d97706;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 14px 48px;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Inter, sans-serif;
      line-height: 1.45;
    }
    .wrap { max-width: 680px; margin: 0 auto; }
    .brand {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 16px;
      padding: 12px 16px;
      background: #0f172a;
      color: #fff;
      border-radius: 12px;
    }
    .brand-title { font-weight: 800; font-size: 15px; letter-spacing: -0.01em; }
    .brand-sub { font-size: 11px; color: #94a3b8; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px;
      box-shadow: 0 4px 18px rgba(15, 23, 42, 0.06);
      margin-bottom: 16px;
    }
    .search-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .input {
      flex: 1;
      min-width: 210px;
      padding: 10px 13px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 13px;
    }
    .btn {
      padding: 10px 18px;
      background: var(--blue);
      color: #fff;
      border: none;
      border-radius: 8px;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
    }
    .banner-ok {
      padding: 16px;
      border-radius: 12px;
      background: #ecfdf5;
      border: 2px solid #10b981;
      color: #065f46;
      margin-bottom: 16px;
    }
    .banner-bad {
      padding: 16px;
      border-radius: 12px;
      background: #fef2f2;
      border: 2px solid #ef4444;
      color: #991b1b;
      margin-bottom: 16px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
      gap: 12px;
      margin-top: 12px;
    }
    .kv {
      padding: 10px 12px;
      background: #f8fafc;
      border: 1px solid var(--border);
      border-radius: 8px;
    }
    .kv-label { font-size: 10.5px; text-transform: uppercase; color: var(--muted); font-weight: 700; }
    .kv-val { font-size: 14px; font-weight: 800; margin-top: 2px; word-break: break-word; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 12.5px; }
    th, td { padding: 9px 10px; border-bottom: 1px solid var(--border); text-align: left; }
    th { background: #f8fafc; font-size: 10.5px; text-transform: uppercase; color: var(--muted); }
    .warn-box {
      margin-top: 14px;
      padding: 11px 13px;
      border-radius: 8px;
      background: #fffbeb;
      border: 1px solid #fcd34d;
      color: #92400e;
      font-size: 12px;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="brand">
      <div>
        <div class="brand-title">Billmate Cryptographic Invoice Verification</div>
        <div class="brand-sub">Ed25519 Asymmetric Digital Signature &amp; Anti-AI-Forgery Ledger</div>
      </div>
      <div class="mono" style="font-size:11px;background:#1e293b;padding:4px 9px;border-radius:6px;color:#38bdf8;">Ed25519 BMV1</div>
    </div>

    <div class="card">
      <div style="font-size:13px;font-weight:700;margin-bottom:8px;">Verify Paper Invoice Seal Code, Invoice Number, or QR Token</div>
      <form id="verifyForm" class="search-row">
        <input id="queryInput" class="input" placeholder="e.g. SIG-XXXX-XXXX-XXXX-XXXX or INV-..." required />
        <button type="submit" class="btn">Verify Authenticity</button>
      </form>
    </div>

    <div id="resultRoot"></div>
  </div>

  <script>
    function esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }
    function fmtPkr(cents) {
      var num = Number(cents || 0) / 100;
      return 'PKR ' + num.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    async function runVerify(inputStr) {
      var root = document.getElementById('resultRoot');
      root.innerHTML = '<div class="card">Verifying Ed25519 cryptographic signature...</div>';
      try {
        var params = new URLSearchParams(window.location.search);
        var res = await fetch('/api/v1/public/verify-invoice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: inputStr,
            businessId: params.get('bid') || undefined
          })
        });
        var json = await res.json();
        var d = json.data || {};
        if (!json.success || !d.isAuthentic) {
          root.innerHTML =
            '<div class="banner-bad">' +
              '<div style="font-size:16px;font-weight:900;">FORGED, TAMPERED, OR UNVERIFIED DOCUMENT</div>' +
              '<div style="font-size:13px;margin-top:6px;">' + esc(d.reason || json.error || 'Cryptographic Ed25519 verification failed.') + '</div>' +
              (d.tamperCode ? '<div class="mono" style="font-size:11px;margin-top:6px;">Code: ' + esc(d.tamperCode) + '</div>' : '') +
            '</div>';
          return;
        }
        var p = d.payload || {};
        var items = Array.isArray(p.it) ? p.it : [];
        var rowsHtml = items.map(function(it) {
          return '<tr>' +
            '<td><strong>' + esc(it.n) + '</strong>' +
              (it.sn ? '<div class="mono" style="font-size:11px;color:#0284c7;">S/N: ' + esc(it.sn) + '</div>' : '') +
              (it.w ? '<div style="font-size:11px;color:#059669;">Warranty: ' + esc(it.w) + ' days</div>' : '') +
            '</td>' +
            '<td class="mono">' + esc(it.q) + '</td>' +
            '<td class="mono">' + esc(fmtPkr(it.p)) + '</td>' +
            '<td class="mono"><strong>' + esc(fmtPkr(Math.round(Number(it.q || 0) * Number(it.p || 0)))) + '</strong></td>' +
          '</tr>';
        }).join('');

        root.innerHTML =
          '<div class="banner-ok">' +
            '<div style="font-size:16px;font-weight:900;">AUTHENTIC ED25519-SIGNED COMMERCIAL DOCUMENT</div>' +
            '<div style="font-size:12.5px;margin-top:4px;">Cryptographic signature verified mathematically. Compare every figure below with the printed paper in front of you — if any number, serial, or paid stamp on the paper differs from below, the paper copy was altered after printing!</div>' +
          '</div>' +
          '<div class="card">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">' +
              '<div>' +
                '<div style="font-size:17px;font-weight:900;">' + esc(p.sn) + '</div>' +
                '<div class="mono" style="font-size:12px;color:#64748b;">License: ' + esc(p.lk) + ' • Key: ' + esc(p.kid) + '</div>' +
              '</div>' +
              '<div class="mono" style="padding:5px 10px;border-radius:6px;background:#eff6ff;color:#1e40af;font-weight:800;font-size:12px;">' + esc(d.sealCode) + '</div>' +
            '</div>' +
            '<div class="grid">' +
              '<div class="kv"><div class="kv-label">Document #</div><div class="kv-val mono">' + esc(p.inv) + ' (' + esc(p.dt) + ')</div></div>' +
              '<div class="kv"><div class="kv-label">Issued Timestamp</div><div class="kv-val mono">' + esc(new Date(p.iat).toLocaleString()) + '</div></div>' +
              '<div class="kv"><div class="kv-label">Customer</div><div class="kv-val">' + esc(p.cn) + (p.cp4 ? ' (••' + esc(p.cp4) + ')' : '') + '</div></div>' +
              '<div class="kv"><div class="kv-label">Total Bill Amount</div><div class="kv-val mono" style="color:#1e40af;">' + esc(fmtPkr(p.tot)) + '</div></div>' +
              '<div class="kv"><div class="kv-label">Paid at Issuance</div><div class="kv-val mono" style="color:#059669;">' + esc(fmtPkr(p.pd)) + '</div></div>' +
              '<div class="kv"><div class="kv-label">Balance / Financed Due</div><div class="kv-val mono" style="color:' + (Number(p.due) > 0 ? '#dc2626' : '#059669') + ';">' + esc(fmtPkr(p.due)) + '</div></div>' +
            '</div>' +
            (p.emi ? '<div class="warn-box"><strong>Installment (EMI) Contract:</strong> Down Payment ' + esc(fmtPkr(p.emi.dp)) + ' • Financed ' + esc(fmtPkr(p.emi.fin)) + ' across <strong>' + esc(p.emi.cnt) + ' ' + esc(p.emi.frq) + '</strong> installments.</div>' : '') +
            '<table><thead><tr><th>Verified Item / Serial / Warranty</th><th>Qty</th><th>Unit Rate</th><th>Total</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
            '<div class="mono" style="margin-top:14px;font-size:10.5px;color:#64748b;word-break:break-all;">SHA-256 Digest: ' + esc(d.payloadSha256) + ' • Chain: ' + esc(d.chainHash) + ' (Prev: ' + esc(p.pch) + ')' +
            (d.authorityCertifiedKey ? ' • Authority Root Certified Key' : '') +
            (d.serverLedgerRecorded ? ' • Confirmed in Central Sync Ledger' : '') +
            '</div>' +
          '</div>';
      } catch (err) {
        root.innerHTML = '<div class="banner-bad">Verification request error: ' + esc(err && err.message ? err.message : err) + '</div>';
      }
    }

    document.getElementById('verifyForm').addEventListener('submit', function(e) {
      e.preventDefault();
      var val = document.getElementById('queryInput').value.trim();
      if (val) runVerify(val);
    });

    (function autoBoot() {
      var hash = (window.location.hash || '').replace(/^#/, '').trim();
      var params = new URLSearchParams(window.location.search);
      var q = hash || params.get('token') || params.get('seal') || params.get('inv') || '';
      if (q) {
        document.getElementById('queryInput').value = q.startsWith('BMV1.') ? 'QR Signed Token (' + q.slice(0, 22) + '...)' : q;
        runVerify(q);
      }
    })();
  </script>
</body>
</html>`;
}

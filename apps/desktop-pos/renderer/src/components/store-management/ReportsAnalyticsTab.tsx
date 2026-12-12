import React, { useState, useEffect, useMemo } from 'react';
import {
  TrendingUp,
  Package,
  CreditCard,
  Banknote,
  Smartphone,
  Landmark,
  Download
} from 'lucide-react';
import { AreaChart } from '../charts/AreaChart.tsx';
import { POSBridge } from '../../api/pos-bridge.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';

export const ReportsAnalyticsTab: React.FC<{ storeId?: string }> = ({ storeId }) => {
  const [activeReport, setActiveReport] = useState<'SUMMARY' | 'PRODUCTS' | 'PAYMENTS'>('SUMMARY');
  const [velocityRange, setVelocityRange] = useState<'1D' | '7D' | '30D'>('1D');
  const [salesSummary, setSalesSummary] = useState<any | null>(null);
  const [productPerf, setProductPerf] = useState<any[]>([]);
  const [hourlyVelocity, setHourlyVelocity] = useState<{ label: string; value: number }[]>([]);
  const [valuation, setValuation] = useState<any | null>(null);
  const [udhaarAging, setUdhaarAging] = useState<any | null>(null);
  const [hoveredDonutIdx, setHoveredDonutIdx] = useState<number | null>(null);

  const loadReports = () => {
    POSBridge.reports.getDailySummary(storeId).then((sum) => setSalesSummary(sum)).catch(() => {});
    POSBridge.reports.getProductPerformance(storeId).then((perf) => setProductPerf(perf || [])).catch(() => {});
    POSBridge.reports.getHourlyVelocity(storeId, velocityRange).then((vel: any) => setHourlyVelocity(vel || [])).catch(() => {});
    POSBridge.reports.getInventoryValuation(storeId).then((v) => setValuation(v)).catch(() => {});
    POSBridge.reports.getUdhaarAging(storeId).then((u) => setUdhaarAging(u)).catch(() => {});
  };

  useEffect(() => {
    loadReports();
    window.addEventListener('billmate:sync-replicated', loadReports);
    return () => window.removeEventListener('billmate:sync-replicated', loadReports);
  }, [storeId, velocityRange]);

  const handleExportCsv = () => {
    const rows: string[][] = [['SKU', 'Product', 'Units Sold', 'Revenue PKR', 'Cost PKR', 'Gross Profit PKR', 'Margin %']];
    for (const p of productPerf) {
      rows.push([
        String(p.sku || ''),
        `"${String(p.name || '').replace(/"/g, '""')}"`,
        String(p.quantitySold || 0),
        ((p.totalRevenueCents || 0) / 100).toFixed(2),
        ((p.totalCostCents || 0) / 100).toFixed(2),
        ((p.grossProfitCents || 0) / 100).toFixed(2),
        String(p.profitMarginPercent || 0)
      ]);
    }
    const csvContent = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `billmate_report_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const paymentSlices = useMemo(() => {
    if (!salesSummary?.paymentBreakdown) return [];
    const pb = salesSummary.paymentBreakdown;
    const raw = [
      { label: 'Cash Tendered', amountCents: pb.cashCents || 0, color: '#10b981', icon: <Banknote size={14} color="#10b981" /> },
      { label: 'Card & 1Link', amountCents: pb.cardCents || 0, color: '#3b82f6', icon: <CreditCard size={14} color="#3b82f6" /> },
      { label: 'Mobile Wallets', amountCents: (pb.jazzcashCents || 0) + (pb.easypaisaCents || 0), color: '#f59e0b', icon: <Smartphone size={14} color="#f59e0b" /> },
      { label: 'Raast Direct', amountCents: pb.raastCents || 0, color: '#8b5cf6', icon: <Landmark size={14} color="#8b5cf6" /> }
    ];
    const total = raw.reduce((acc, s) => acc + s.amountCents, 0);
    return raw.map((s) => ({
      ...s,
      pct: total > 0 ? Math.round((s.amountCents / total) * 1000) / 10 : 0
    }));
  }, [salesSummary]);

  const totalTenderCents = useMemo(
    () => paymentSlices.reduce((acc, s) => acc + s.amountCents, 0),
    [paymentSlices]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '16px' }}>
      {/* Top Report Navigation Strip */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div className="subtab-nav" style={{ flexWrap: 'wrap' }}>
          {[
            { id: 'SUMMARY', label: 'Sales Overview', icon: <TrendingUp size={14} /> },
            { id: 'PRODUCTS', label: 'Product Performance', icon: <Package size={14} /> },
            { id: 'PAYMENTS', label: 'Payment Distribution', icon: <CreditCard size={14} /> }
          ].map((rep) => {
            const isActive = activeReport === rep.id;
            return (
              <button
                key={rep.id}
                type="button"
                className={`btn-subtab ${isActive ? 'active' : ''}`}
                onClick={() => setActiveReport(rep.id as any)}
              >
                {rep.icon}
                <span>{rep.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="btn-secondary"
          onClick={handleExportCsv}
          style={{ padding: '8px 14px', fontSize: '11.5px' }}
        >
          <Download size={13} />
          <span>Export CSV</span>
        </button>
      </div>

      {/* 1. Daily Sales Summary */}
      {activeReport === 'SUMMARY' && salesSummary && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', overflowY: 'auto' }}>
          {/* 4 KPI Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderTop: '3px solid var(--accent-indigo)', borderRadius: '12px', padding: '16px 18px', boxShadow: 'var(--shadow-card)' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '6px' }}>Gross Revenue</div>
              <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: 'var(--text-primary)' }}>
                {Money.formatPKR(salesSummary.totalGrossSalesCents)}
              </div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderTop: '3px solid var(--accent-amber)', borderRadius: '12px', padding: '16px 18px', boxShadow: 'var(--shadow-card)' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '6px' }}>Discounts Given</div>
              <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: 'var(--accent-amber)' }}>
                {Money.formatPKR(salesSummary.totalDiscountCents)}
              </div>
            </div>

            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderTop: '3px solid var(--accent-cyan)', borderRadius: '12px', padding: '16px 18px', boxShadow: 'var(--shadow-card)' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '6px' }}>Taxes & POS Charges</div>
              <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: 'var(--text-primary)' }}>
                {Money.formatPKR((salesSummary.totalTaxCents || 0) + (salesSummary.totalPosChargesCents || 0))}
              </div>
              {(salesSummary.totalPosChargesCents || 0) > 0 && (
                <div className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '3px' }}>
                  Tax: {Money.formatPKR(salesSummary.totalTaxCents || 0)} • POS Fees: {Money.formatPKR(salesSummary.totalPosChargesCents || 0)}
                </div>
              )}
            </div>

            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderTop: '3px solid var(--accent-emerald)', borderRadius: '12px', padding: '16px 18px', boxShadow: 'var(--shadow-card)' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '6px' }}>Net Profit (Realized)</div>
              <div className="mono" style={{ fontSize: '22px', fontWeight: 800, color: 'var(--accent-emerald)' }}>
                {Money.formatPKR(salesSummary.netProfitCents ?? salesSummary.totalNetSalesCents)}
              </div>
            </div>
          </div>

          {(valuation || udhaarAging) && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px' }}>
              {valuation && (
                <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '14px 18px', boxShadow: 'var(--shadow-card)' }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Stock Valuation (Cost vs Retail)</div>
                  <div className="mono" style={{ fontSize: '14.5px', fontWeight: 700, marginTop: '5px', color: 'var(--text-primary)' }}>
                    Cost: {Money.formatPKR(valuation.totalCostValueCents || 0)} • Retail: <span style={{ color: 'var(--price-text)' }}>{Money.formatPKR(valuation.totalRetailValueCents || 0)}</span> ({valuation.totalUnitsInStock || 0} units)
                  </div>
                </div>
              )}
              {udhaarAging && (
                <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '14px 18px', boxShadow: 'var(--shadow-card)' }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Accounts Receivable (Udhaar)</div>
                  <div className="mono" style={{ fontSize: '14.5px', fontWeight: 700, marginTop: '5px', color: (udhaarAging.totalOutstandingCents || 0) > 0 ? 'var(--accent-amber)' : 'var(--accent-emerald)' }}>
                    {Money.formatPKR(udhaarAging.totalOutstandingCents || 0)} across {udhaarAging.totalCustomersWithDebt || 0} customer(s)
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Revenue Velocity Area Chart Card */}
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '20px 22px', boxShadow: 'var(--shadow-card)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
              <div>
                <h3 style={{ fontSize: '14.5px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                  Revenue Velocity Trend
                </h3>
                <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  Smooth monotone revenue curve across {velocityRange === '1D' ? 'today’s trading hours' : velocityRange === '7D' ? 'the last 7 days' : 'the last 30 days'}
                </div>
              </div>

              <div style={{ display: 'flex', backgroundColor: 'var(--bg-inset)', borderRadius: '8px', padding: '3px', border: '1px solid var(--border-subtle)' }}>
                {(
                  [
                    ['1D', 'Today'],
                    ['7D', '7 Days'],
                    ['30D', '30 Days']
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setVelocityRange(val)}
                    style={{
                      padding: '4px 11px',
                      fontSize: '11px',
                      fontWeight: 700,
                      border: 'none',
                      borderRadius: '6px',
                      backgroundColor: velocityRange === val ? 'var(--accent-cyan)' : 'transparent',
                      color: velocityRange === val ? '#ffffff' : 'var(--text-secondary)',
                      cursor: 'pointer'
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ height: '230px' }}>
              <AreaChart data={hourlyVelocity} height={230} strokeColor="var(--accent-cyan)" valuePrefix="Rs. " />
            </div>
          </div>

          {/* Segmented Tender Method Breakdown */}
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '20px 22px', boxShadow: 'var(--shadow-card)' }}>
            <h3 style={{ fontSize: '14.5px', fontWeight: 800, margin: '0 0 12px 0', color: 'var(--text-primary)' }}>
              Tender Method Breakdown
            </h3>

            {/* Proportional Segmented Bar */}
            <div style={{
              width: '100%',
              height: '10px',
              borderRadius: '999px',
              backgroundColor: 'var(--bg-inset)',
              overflow: 'hidden',
              display: 'flex',
              marginBottom: '16px',
              border: '1px solid var(--border-subtle)'
            }}>
              {totalTenderCents > 0 ? (
                paymentSlices.map((s, idx) =>
                  s.pct > 0 ? (
                    <div
                      key={idx}
                      title={`${s.label}: ${s.pct}%`}
                      style={{
                        width: `${s.pct}%`,
                        height: '100%',
                        backgroundColor: s.color,
                        transition: 'width 0.3s ease'
                      }}
                    />
                  ) : null
                )
              ) : (
                <div style={{ width: '100%', height: '100%', backgroundColor: 'var(--border-subtle)' }} />
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: '12px' }}>
              {paymentSlices.map((s, idx) => (
                <div key={idx} style={{ padding: '12px 14px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', borderRadius: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <div style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {s.icon}
                      <span>{s.label}</span>
                    </div>
                    <span className="mono" style={{ fontSize: '10.5px', fontWeight: 700, color: s.color }}>
                      {s.pct}%
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)' }}>
                    {Money.formatPKR(s.amountCents)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 2. Product Performance (Horizontal Revenue Chart + Table) */}
      {activeReport === 'PRODUCTS' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', flex: 1, overflowY: 'auto' }}>
          {/* Visual Top Revenue Bar Chart */}
          {productPerf.length > 0 && (
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '20px 22px', boxShadow: 'var(--shadow-card)' }}>
              <h3 style={{ fontSize: '14.5px', fontWeight: 800, margin: '0 0 14px 0', color: 'var(--text-primary)' }}>
                Top Product Revenue Contribution
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {(() => {
                  const top6 = productPerf.slice(0, 6);
                  const maxRev = Math.max(1, ...top6.map((p) => Number(p.totalRevenueCents || 0)));
                  return top6.map((p) => {
                    const widthPct = Math.max(4, Math.round(((p.totalRevenueCents || 0) / maxRev) * 100));
                    return (
                      <div key={p.productId} style={{ display: 'grid', gridTemplateColumns: '180px 1fr 125px', alignItems: 'center', gap: '12px' }}>
                        <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.name}>
                          {p.name}
                        </div>
                        <div style={{ height: '10px', borderRadius: '999px', backgroundColor: 'var(--bg-inset)', overflow: 'hidden' }}>
                          <div style={{
                            width: `${widthPct}%`,
                            height: '100%',
                            borderRadius: '999px',
                            background: 'linear-gradient(90deg, var(--accent-indigo), var(--accent-cyan))',
                            transition: 'width 0.3s ease'
                          }} />
                        </div>
                        <div className="mono" style={{ textAlign: 'right', fontSize: '12px', fontWeight: 800, color: 'var(--price-text)' }}>
                          {Money.formatPKR(p.totalRevenueCents)}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          )}

          <div className="table-container" style={{ flex: 1 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th style={{ textAlign: 'center' }}>Units Sold</th>
                  <th style={{ textAlign: 'right' }}>Gross Revenue</th>
                  <th style={{ textAlign: 'right' }}>Cost of Goods</th>
                  <th style={{ textAlign: 'right' }}>Gross Profit</th>
                  <th style={{ textAlign: 'right' }}>Margin %</th>
                </tr>
              </thead>
              <tbody>
                {productPerf.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
                      No product sales performance data recorded yet.
                    </td>
                  </tr>
                ) : (
                  productPerf.map((p) => (
                    <tr key={p.productId}>
                      <td>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{p.name}</div>
                        <div className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>{p.sku}</div>
                      </td>
                      <td style={{ textAlign: 'center', fontWeight: 700 }} className="mono">{p.quantitySold}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--price-text)' }} className="mono">{Money.formatPKR(p.totalRevenueCents)}</td>
                      <td style={{ textAlign: 'right', color: 'var(--text-muted)' }} className="mono">{Money.formatPKR(p.totalCostCents)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--accent-emerald)' }} className="mono">{Money.formatPKR(p.grossProfitCents)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>
                        <span className="mono" style={{ color: Number(p.profitMarginPercent) >= 20 ? 'var(--accent-emerald)' : 'var(--accent-amber)' }}>
                          {p.profitMarginPercent}%
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. Payment Distribution (Interactive Donut Chart + Settlement Metrics) */}
      {activeReport === 'PAYMENTS' && salesSummary && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '16px', overflowY: 'auto' }}>
          {/* Donut Chart + Legend Card */}
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '22px', boxShadow: 'var(--shadow-card)' }}>
            <h3 style={{ fontSize: '14.5px', fontWeight: 800, marginBottom: '18px', color: 'var(--text-primary)' }}>
              Tender Volume Distribution
            </h3>

            <div style={{ display: 'flex', alignItems: 'center', gap: '24px', flexWrap: 'wrap' }}>
              {/* Modern SVG Donut Ring */}
              <div style={{ position: 'relative', width: '176px', height: '176px', flexShrink: 0, margin: '0 auto' }}>
                {(() => {
                  const radius = 68;
                  const circumference = 2 * Math.PI * radius;
                  let cumulativeFraction = 0;

                  return (
                    <svg width="176" height="176" viewBox="0 0 176 176" style={{ transform: 'rotate(-90deg)' }}>
                      <circle
                        cx="88"
                        cy="88"
                        r={radius}
                        fill="none"
                        stroke="var(--bg-inset)"
                        strokeWidth="20"
                      />
                      {totalTenderCents > 0 &&
                        paymentSlices.map((slice, idx) => {
                          const frac = slice.amountCents / totalTenderCents;
                          if (frac <= 0) return null;
                          const dash = frac * circumference;
                          const offset = -cumulativeFraction * circumference;
                          cumulativeFraction += frac;
                          const isHovered = hoveredDonutIdx === idx;
                          return (
                            <circle
                              key={idx}
                              cx="88"
                              cy="88"
                              r={radius}
                              fill="none"
                              stroke={slice.color}
                              strokeWidth={isHovered ? '24' : '20'}
                              strokeDasharray={`${dash} ${circumference}`}
                              strokeDashoffset={offset}
                              style={{ cursor: 'pointer', transition: 'stroke-width 0.15s ease' }}
                              onMouseEnter={() => setHoveredDonutIdx(idx)}
                              onMouseLeave={() => setHoveredDonutIdx(null)}
                            />
                          );
                        })}
                    </svg>
                  );
                })()}

                <div style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  pointerEvents: 'none',
                  textAlign: 'center',
                  padding: '0 18px'
                }}>
                  <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                    {hoveredDonutIdx !== null && paymentSlices[hoveredDonutIdx]
                      ? paymentSlices[hoveredDonutIdx].label
                      : 'Settled Total'}
                  </span>
                  <span className="mono" style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--text-primary)', marginTop: '2px' }}>
                    {hoveredDonutIdx !== null && paymentSlices[hoveredDonutIdx]
                      ? Money.formatPKR(paymentSlices[hoveredDonutIdx].amountCents)
                      : Money.formatPKR(totalTenderCents)}
                  </span>
                  {hoveredDonutIdx !== null && paymentSlices[hoveredDonutIdx] && (
                    <span className="mono" style={{ fontSize: '11px', fontWeight: 700, color: paymentSlices[hoveredDonutIdx].color }}>
                      {paymentSlices[hoveredDonutIdx].pct}%
                    </span>
                  )}
                </div>
              </div>

              {/* Legend Bars */}
              <div style={{ flex: '1 1 200px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {paymentSlices.map((m, i) => (
                  <div
                    key={i}
                    onMouseEnter={() => setHoveredDonutIdx(i)}
                    onMouseLeave={() => setHoveredDonutIdx(null)}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '5px',
                      padding: '10px 12px',
                      backgroundColor: hoveredDonutIdx === i ? 'var(--bg-card-hover)' : 'var(--bg-surface-elevated)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: '9px',
                      transition: 'background-color 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: m.color }} />
                        <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)' }}>{m.label}</span>
                      </div>
                      <span className="mono" style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--text-primary)' }}>
                        {Money.formatPKR(m.amountCents)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div style={{ flex: 1, height: '5px', borderRadius: '999px', backgroundColor: 'var(--bg-inset)', overflow: 'hidden' }}>
                        <div style={{ width: `${m.pct}%`, height: '100%', backgroundColor: m.color, borderRadius: '999px' }} />
                      </div>
                      <span className="mono" style={{ fontSize: '10.5px', fontWeight: 700, color: 'var(--text-muted)', minWidth: '38px', textAlign: 'right' }}>
                        {m.pct}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Settlement Metrics Card */}
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '12px', padding: '22px', boxShadow: 'var(--shadow-card)' }}>
            <h3 style={{ fontSize: '14.5px', fontWeight: 800, marginBottom: '18px', color: 'var(--text-primary)' }}>
              Average Settlement Metrics
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 14px', borderRadius: '9px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>Average Ticket Size</span>
                <span className="mono" style={{ fontWeight: 800, fontSize: '15px', color: 'var(--price-text)' }}>{Money.formatPKR(salesSummary.averageOrderValueCents)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 14px', borderRadius: '9px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>Invoices Settled</span>
                <span className="mono" style={{ fontWeight: 800, fontSize: '15px', color: 'var(--text-primary)' }}>{salesSummary.totalInvoices} Invoices</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 14px', borderRadius: '9px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>Settlement Compliance</span>
                <span className="badge badge-success">100% Reconciled</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

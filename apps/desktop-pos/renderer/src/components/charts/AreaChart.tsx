import React, { useState, useMemo } from 'react';
import { BarChart3, Activity, TrendingUp } from 'lucide-react';

export interface DataPoint {
  label: string;
  value: number;
}

interface AreaChartProps {
  data: DataPoint[];
  height?: number;
  strokeColor?: string;
  fillGradientStart?: string;
  fillGradientEnd?: string;
  valuePrefix?: string;
}

function computeNiceScale(maxValue: number, tickCount: number = 3): { niceMax: number; ticks: number[] } {
  if (maxValue <= 0) {
    return { niceMax: 1000, ticks: [1000, 500, 0] };
  }
  const rawStep = maxValue / tickCount;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const residual = rawStep / magnitude;

  let niceFraction = 10;
  if (residual <= 1) niceFraction = 1;
  else if (residual <= 2) niceFraction = 2;
  else if (residual <= 2.5) niceFraction = 2.5;
  else if (residual <= 5) niceFraction = 5;

  const step = niceFraction * magnitude;
  const niceMax = Math.ceil(maxValue / step) * step;
  const ticks: number[] = [];
  for (let v = niceMax; v >= -step * 0.001; v -= step) {
    ticks.push(Math.max(0, Math.round(v)));
  }
  return { niceMax, ticks };
}

function formatCompact(val: number, prefix: string): string {
  if (val === 0) return `${prefix}0`;
  if (val >= 1_000_000) {
    const m = val / 1_000_000;
    return `${prefix}${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (val >= 1_000) {
    const k = val / 1_000;
    return `${prefix}${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return `${prefix}${val.toLocaleString()}`;
}

/**
 * Completely redesigned Modern Pill-Column & Stepped-Bar Analytics Graph:
 * - Architectural vertical capsule tracks so zero-revenue slots look intentional & structured
 * - Luminous rounded gradient columns with peak crown indicator & inline callout badges
 * - Dashed period average benchmark line
 * - Interactive spotlight hover card with % share & comparison vs average
 * - Instant toggle between Capsule Columns & Stepped Horizon view
 */
export const AreaChart: React.FC<AreaChartProps> = ({
  data,
  height = 230,
  strokeColor = 'var(--accent-indigo)',
  valuePrefix = 'Rs. '
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [mode, setMode] = useState<'COLUMNS' | 'HORIZON'>('COLUMNS');

  const safePoints = useMemo(
    () =>
      (data || []).map((d) => ({
        label: d.label,
        value: Math.max(0, Number(d.value || 0))
      })),
    [data]
  );

  if (safePoints.length === 0) {
    return (
      <div
        style={{
          height,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '6px',
          color: 'var(--text-muted)',
          fontSize: '12px',
          backgroundColor: 'var(--bg-inset)',
          borderRadius: '12px',
          border: '1px dashed var(--border-subtle)'
        }}
      >
        <BarChart3 size={20} style={{ opacity: 0.45 }} />
        <span>No analytics records in this period</span>
      </div>
    );
  }

  const values = safePoints.map((p) => p.value);
  const totalValue = values.reduce((acc, v) => acc + v, 0);
  const hasData = totalValue > 0;
  const maxVal = Math.max(...values, 0);
  const peakIdx = hasData ? values.indexOf(maxVal) : -1;
  const nonZeroValues = values.filter((v) => v > 0);
  const avgValue = hasData ? Math.round(totalValue / safePoints.length) : 0;
  const activeDayAvg = nonZeroValues.length > 0 ? Math.round(totalValue / nonZeroValues.length) : 0;

  const { niceMax, ticks } = computeNiceScale(maxVal, 3);
  const avgPctFromBottom = hasData && niceMax > 0 ? Math.min(96, Math.max(4, (avgValue / niceMax) * 100)) : 0;

  const isDense = safePoints.length > 14;
  const labelStride = safePoints.length > 20 ? 4 : safePoints.length > 12 ? 2 : 1;
  const activeItem = hoveredIdx !== null ? safePoints[hoveredIdx] : null;
  const activeSharePct = activeItem && totalValue > 0 ? ((activeItem.value / totalValue) * 100).toFixed(1) : '0.0';

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        userSelect: 'none'
      }}
    >
      {/* Top Micro Summary Strip + View Mode Toggle */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          marginBottom: '8px',
          minHeight: '24px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '11px' }}>
          {activeItem ? (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '2px 10px',
                borderRadius: '6px',
                backgroundColor: 'var(--accent-soft)',
                border: '1px solid var(--border-accent)',
                color: 'var(--text-primary)'
              }}
            >
              <span style={{ fontWeight: 700, color: 'var(--accent-text)' }}>{activeItem.label}</span>
              <span className="mono" style={{ fontWeight: 800, color: 'var(--price-text)' }}>
                {valuePrefix}{activeItem.value.toLocaleString()}
              </span>
              {hasData && (
                <span style={{ color: 'var(--text-muted)', fontSize: '10.5px' }}>
                  ({activeSharePct}% of window)
                </span>
              )}
            </div>
          ) : hasData ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '12px', color: 'var(--text-muted)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <TrendingUp size={12} color="var(--accent-emerald)" />
                <span>Active Slot Avg:</span>
                <strong className="mono" style={{ color: 'var(--text-secondary)' }}>
                  {formatCompact(activeDayAvg, valuePrefix)}
                </strong>
              </span>
              <span>•</span>
              <span>
                Active Slots: <strong style={{ color: 'var(--text-secondary)' }}>{nonZeroValues.length}/{safePoints.length}</strong>
              </span>
            </div>
          ) : (
            <span style={{ color: 'var(--text-muted)', fontSize: '11px' }}>
              Awaiting completed transactions in this timeframe ({valuePrefix}0)
            </span>
          )}
        </div>

        {/* View Switcher: Capsule Columns vs Stepped Horizon */}
        <div
          style={{
            display: 'inline-flex',
            backgroundColor: 'var(--bg-inset)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '6px',
            padding: '2px',
            gap: '2px'
          }}
        >
          <button
            type="button"
            onClick={() => setMode('COLUMNS')}
            title="Capsule Column View"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '2px 7px',
              fontSize: '10px',
              fontWeight: 700,
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              backgroundColor: mode === 'COLUMNS' ? 'var(--bg-card)' : 'transparent',
              color: mode === 'COLUMNS' ? 'var(--text-primary)' : 'var(--text-muted)',
              boxShadow: mode === 'COLUMNS' ? '0 1px 2px rgba(0,0,0,0.12)' : 'none'
            }}
          >
            <BarChart3 size={11} />
            <span>Columns</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('HORIZON')}
            title="Stepped Horizon View"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              padding: '2px 7px',
              fontSize: '10px',
              fontWeight: 700,
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              backgroundColor: mode === 'HORIZON' ? 'var(--bg-card)' : 'transparent',
              color: mode === 'HORIZON' ? 'var(--text-primary)' : 'var(--text-muted)',
              boxShadow: mode === 'HORIZON' ? '0 1px 2px rgba(0,0,0,0.12)' : 'none'
            }}
          >
            <Activity size={11} />
            <span>Horizon</span>
          </button>
        </div>
      </div>

      {/* Main Plot Area: Y-Axis Ticks + Interactive Capsule Columns / Horizon */}
      <div style={{ flex: 1, display: 'flex', gap: '10px', minHeight: 0 }}>
        {/* Left Y-Axis Scale */}
        <div
          style={{
            width: '58px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            paddingBottom: '22px',
            textAlign: 'right',
            flexShrink: 0
          }}
        >
          {ticks.map((t, idx) => (
            <span
              key={idx}
              className="mono"
              style={{
                fontSize: '10px',
                fontWeight: 600,
                color: 'var(--chart-axis)',
                lineHeight: 1
              }}
            >
              {formatCompact(t, valuePrefix)}
            </span>
          ))}
        </div>

        {/* Plot Canvas */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <div
            style={{
              flex: 1,
              position: 'relative',
              display: 'flex',
              alignItems: 'flex-end',
              gap: isDense ? '4px' : '10px',
              padding: '6px 6px 0 6px',
              borderBottom: '1px solid var(--border-subtle)'
            }}
          >
            {/* Subtle Horizontal Reference Gridlines */}
            {ticks.map((_, idx) => {
              const topPct = (idx / Math.max(1, ticks.length - 1)) * 100;
              return (
                <div
                  key={idx}
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: `${topPct}%`,
                    borderTop: idx === ticks.length - 1 ? 'none' : '1px dashed var(--chart-grid)',
                    pointerEvents: 'none'
                  }}
                />
              );
            })}

            {/* Period Average Benchmark Line */}
            {hasData && avgValue > 0 && (
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: `${avgPctFromBottom}%`,
                  borderTop: '1.5px dashed var(--accent-amber)',
                  opacity: 0.65,
                  pointerEvents: 'none',
                  zIndex: 3
                }}
              >
                <span
                  className="mono"
                  style={{
                    position: 'absolute',
                    right: '4px',
                    top: '-15px',
                    fontSize: '9px',
                    fontWeight: 700,
                    padding: '1px 5px',
                    borderRadius: '4px',
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--accent-amber)'
                  }}
                >
                  Avg {formatCompact(avgValue, valuePrefix)}
                </span>
              </div>
            )}

            {/* Column Slots */}
            {safePoints.map((pt, i) => {
              const isHovered = hoveredIdx === i;
              const isPeak = i === peakIdx && pt.value > 0;
              const fillPct = hasData && niceMax > 0 ? Math.min(100, (pt.value / niceMax) * 100) : 0;
              const barHeightPct = pt.value > 0 ? Math.max(6, fillPct) : 0;

              return (
                <div
                  key={i}
                  onMouseEnter={() => setHoveredIdx(i)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  style={{
                    flex: 1,
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'flex-end',
                    alignItems: 'center',
                    position: 'relative',
                    cursor: 'pointer',
                    zIndex: isHovered ? 5 : 2
                  }}
                >
                  {/* Value Pill Above Bar (shown on hover, or always on non-zero bars when <= 8 columns) */}
                  {(isHovered || (!isDense && safePoints.length <= 8 && pt.value > 0)) && (
                    <div
                      className="mono"
                      style={{
                        position: 'absolute',
                        bottom: `calc(${barHeightPct}% + 6px)`,
                        fontSize: '9.5px',
                        fontWeight: 800,
                        padding: '2px 6px',
                        borderRadius: '5px',
                        backgroundColor: isHovered ? 'var(--tooltip-bg)' : 'var(--bg-surface-elevated)',
                        border: `1px solid ${isHovered || isPeak ? 'var(--border-accent)' : 'var(--border-subtle)'}`,
                        color: pt.value > 0 ? 'var(--price-text)' : 'var(--text-muted)',
                        boxShadow: isHovered ? 'var(--shadow-card)' : 'none',
                        whiteSpace: 'nowrap',
                        pointerEvents: 'none',
                        zIndex: 8
                      }}
                    >
                      {formatCompact(pt.value, valuePrefix)}
                    </div>
                  )}

                  {mode === 'COLUMNS' ? (
                    /* Capsule Track + Gradient Column */
                    <div
                      style={{
                        width: '100%',
                        maxWidth: safePoints.length <= 8 ? '44px' : safePoints.length <= 14 ? '28px' : '16px',
                        height: '100%',
                        borderRadius: '8px 8px 4px 4px',
                        backgroundColor: isHovered ? 'var(--bg-card-hover)' : 'var(--bg-inset)',
                        border: `1px solid ${isHovered ? 'var(--border-strong)' : 'var(--border-subtle)'}`,
                        display: 'flex',
                        alignItems: 'flex-end',
                        overflow: 'hidden',
                        padding: '2px',
                        transition: 'background-color 0.15s ease, border-color 0.15s ease'
                      }}
                    >
                      {pt.value > 0 ? (
                        <div
                          style={{
                            width: '100%',
                            height: `${barHeightPct}%`,
                            borderRadius: '6px 6px 3px 3px',
                            background: isPeak
                              ? `linear-gradient(180deg, var(--accent-cyan) 0%, ${strokeColor} 100%)`
                              : `linear-gradient(180deg, ${strokeColor} 0%, color-mix(in srgb, ${strokeColor} 62%, transparent) 100%)`,
                            boxShadow: isHovered || isPeak ? 'var(--shadow-glow-indigo)' : 'none',
                            borderTop: '2px solid rgba(255, 255, 255, 0.45)',
                            transition: 'height 0.35s cubic-bezier(0.16, 1, 0.3, 1), filter 0.15s ease',
                            filter: isHovered ? 'brightness(1.1)' : 'none'
                          }}
                        />
                      ) : (
                        <div
                          style={{
                            width: '100%',
                            height: '3px',
                            borderRadius: '2px',
                            backgroundColor: 'var(--border-subtle)',
                            opacity: 0.6
                          }}
                        />
                      )}
                    </div>
                  ) : (
                    /* Stepped Horizon Block View */
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        display: 'flex',
                        alignItems: 'flex-end',
                        backgroundColor: isHovered ? 'var(--table-row-hover)' : 'transparent',
                        borderRadius: '4px 4px 0 0'
                      }}
                    >
                      <div
                        style={{
                          width: '100%',
                          height: pt.value > 0 ? `${barHeightPct}%` : '2px',
                          borderTop: `2.5px solid ${pt.value > 0 ? strokeColor : 'var(--border-subtle)'}`,
                          background:
                            pt.value > 0
                              ? `linear-gradient(180deg, color-mix(in srgb, ${strokeColor} 34%, transparent) 0%, color-mix(in srgb, ${strokeColor} 5%, transparent) 100%)`
                              : 'transparent',
                          borderRadius: '3px 3px 0 0',
                          transition: 'height 0.3s ease'
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* X-Axis Slot Labels */}
          <div
            style={{
              height: '22px',
              display: 'flex',
              alignItems: 'center',
              gap: isDense ? '4px' : '10px',
              padding: '0 6px'
            }}
          >
            {safePoints.map((pt, i) => {
              const isHovered = hoveredIdx === i;
              const show = isHovered || i === 0 || i === safePoints.length - 1 || i % labelStride === 0;
              return (
                <div
                  key={i}
                  style={{
                    flex: 1,
                    textAlign: 'center',
                    fontSize: '10px',
                    fontWeight: isHovered ? 700 : 500,
                    color: isHovered ? 'var(--text-primary)' : 'var(--chart-axis)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                  }}
                >
                  {show ? pt.label : ''}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { useState, useEffect, useRef } from 'react';
import { Sun, Moon, Sparkles, Droplets, Flame, ChevronDown, Check } from 'lucide-react';

export type AppTheme = 'dark' | 'light' | 'emerald' | 'nordic' | 'sunset';

export interface ThemeOption {
  id: AppTheme;
  name: string;
  category: string;
  icon: React.ReactNode;
  previewBg: string;
  previewAccent: string;
  previewText: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'dark',
    name: 'Midnight Obsidian',
    category: 'Deep Carbon & Indigo',
    icon: <Moon size={14} />,
    previewBg: '#080c16',
    previewAccent: '#6366f1',
    previewText: '#f8fafc'
  },
  {
    id: 'light',
    name: 'Pure Daylight',
    category: 'Crisp Alabaster Light',
    icon: <Sun size={14} />,
    previewBg: '#f8fafc',
    previewAccent: '#4f46e5',
    previewText: '#0f172a'
  },
  {
    id: 'nordic',
    name: 'Nordic Frost',
    category: 'Glacier Light & Sapphire',
    icon: <Droplets size={14} />,
    previewBg: '#eaf1f8',
    previewAccent: '#0284c7',
    previewText: '#0c1929'
  },
  {
    id: 'emerald',
    name: 'Emerald Graphite',
    category: 'Botanical Slate Studio',
    icon: <Sparkles size={14} />,
    previewBg: '#0a0f0e',
    previewAccent: '#10b981',
    previewText: '#f4f7f6'
  },
  {
    id: 'sunset',
    name: 'Velvet Espresso',
    category: 'Warm Carbon & Gold',
    icon: <Flame size={14} />,
    previewBg: '#0f0e0d',
    previewAccent: '#d97706',
    previewText: '#fafaf9'
  }
];

export function getStoredTheme(): AppTheme {
  try {
    const t = localStorage.getItem('billmate_theme') as AppTheme;
    if (t && THEME_OPTIONS.some((o) => o.id === t)) {
      return t;
    }
  } catch { /* fallback */ }
  return 'dark';
}

export function applyTheme(theme: AppTheme) {
  try {
    localStorage.setItem('billmate_theme', theme);
  } catch { /* fallback */ }
  document.documentElement.setAttribute('data-theme', theme);
  window.dispatchEvent(new CustomEvent('billmate:theme-changed', { detail: { theme } }));
}

interface ThemeSwitcherProps {
  compact?: boolean;
}

export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({ compact = false }) => {
  const [currentTheme, setCurrentTheme] = useState<AppTheme>(getStoredTheme);
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    applyTheme(currentTheme);

    const handleThemeChange = (e: any) => {
      if (e.detail?.theme && e.detail.theme !== currentTheme) {
        setCurrentTheme(e.detail.theme);
      }
    };
    window.addEventListener('billmate:theme-changed', handleThemeChange);

    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);

    return () => {
      window.removeEventListener('billmate:theme-changed', handleThemeChange);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [currentTheme]);

  const activeOption = THEME_OPTIONS.find((t) => t.id === currentTheme) || THEME_OPTIONS[0];

  const handleSelect = (themeId: AppTheme) => {
    setCurrentTheme(themeId);
    applyTheme(themeId);
    setIsOpen(false);
  };

  return (
    <div ref={dropdownRef} style={{ position: 'relative', display: 'inline-block' }}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="btn-secondary"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: compact ? '6px 10px' : '7px 12px',
          fontSize: '12px',
          fontWeight: 600,
          cursor: 'pointer',
          borderRadius: '8px',
          height: compact ? '32px' : '36px',
          border: '1px solid var(--border-subtle)',
          backgroundColor: 'var(--bg-surface-elevated)',
          color: 'var(--text-primary)',
          boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
        }}
        title="Change application theme (Light / Dark / Emerald / Nordic / Sunset)"
      >
        <span style={{ display: 'flex', alignItems: 'center', color: activeOption.previewAccent }}>
          {activeOption.icon}
        </span>
        {!compact && (
          <span style={{ fontSize: '11px', letterSpacing: '-0.01em' }}>
            {activeOption.name}
          </span>
        )}
        <ChevronDown size={12} color="var(--text-muted)" style={{ transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }} />
      </button>

      {isOpen && (
        <div
          style={{
            position: 'absolute',
            right: 0,
            top: 'calc(100% + 6px)',
            width: '230px',
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-strong)',
            borderRadius: '10px',
            boxShadow: '0 12px 30px -4px rgba(0,0,0,0.4)',
            padding: '6px',
            zIndex: 9999,
            animation: 'fadeIn 0.12s ease'
          }}
        >
          <div
            style={{
              padding: '6px 10px 8px 10px',
              fontSize: '10px',
              fontWeight: 700,
              textTransform: 'uppercase',
              color: 'var(--text-muted)',
              letterSpacing: '0.06em',
              borderBottom: '1px solid var(--border-subtle)',
              marginBottom: '4px'
            }}
          >
            Interface Themes
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            {THEME_OPTIONS.map((theme) => {
              const isSelected = theme.id === currentTheme;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => handleSelect(theme.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: isSelected ? '1px solid var(--border-accent)' : '1px solid transparent',
                    backgroundColor: isSelected ? 'var(--bg-card-hover)' : 'transparent',
                    color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.12s ease'
                  }}
                  onMouseEnter={(e) => {
                    if (!isSelected) {
                      e.currentTarget.style.backgroundColor = 'var(--bg-surface-elevated)';
                      e.currentTarget.style.color = 'var(--text-primary)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!isSelected) {
                      e.currentTarget.style.backgroundColor = 'transparent';
                      e.currentTarget.style.color = 'var(--text-secondary)';
                    }
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    {/* Swatch circle preview */}
                    <div
                      style={{
                        width: '20px',
                        height: '20px',
                        borderRadius: '50%',
                        backgroundColor: theme.previewBg,
                        border: `2px solid ${theme.previewAccent}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        boxShadow: '0 2px 5px rgba(0,0,0,0.2)'
                      }}
                    >
                      <div
                        style={{
                          width: '6px',
                          height: '6px',
                          borderRadius: '50%',
                          backgroundColor: theme.previewAccent
                        }}
                      />
                    </div>

                    <div>
                      <div style={{ fontSize: '12px', fontWeight: isSelected ? 700 : 600, color: 'var(--text-primary)' }}>
                        {theme.name}
                      </div>
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                        {theme.category}
                      </div>
                    </div>
                  </div>

                  {isSelected && (
                    <Check size={14} color={theme.previewAccent} style={{ flexShrink: 0 }} />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};


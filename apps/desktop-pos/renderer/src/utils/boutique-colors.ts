export interface ColorSwatch {
  name: string;
  hex: string;
  isCustom?: boolean;
}

export const STANDARD_BOUTIQUE_COLORS: ColorSwatch[] = [
  { name: 'Jet Black', hex: '#111827' },
  { name: 'Crisp White', hex: '#ffffff' },
  { name: 'Off-White', hex: '#f8fafc' },
  { name: 'Navy Blue', hex: '#1e3a8a' },
  { name: 'Maroon', hex: '#881337' },
  { name: 'Emerald Green', hex: '#065f46' },
  { name: 'Mustard Yellow', hex: '#d97706' },
  { name: 'Dusty Pink', hex: '#db2777' },
  { name: 'Charcoal Grey', hex: '#334155' },
  { name: 'Sky Blue', hex: '#38bdf8' },
  { name: 'Plum Purple', hex: '#581c87' },
  { name: 'Olive Sage', hex: '#4d7c0f' },
  { name: 'Rust Terracotta', hex: '#c2410c' },
  { name: 'Teal Mist', hex: '#0f766e' }
];

export const STANDARD_SIZE_GROUPS = {
  ALPHA: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'],
  NUMERIC: ['36', '38', '39', '40', '42', '44', '46'],
  WAIST: ['28', '30', '32', '34', '36', '38', '40'],
  KIDS: ['2-3Y', '4-5Y', '6-7Y', '8-9Y', '10-11Y'],
  FREE: ['Free Size', 'Unstitched']
} as const;

export const BOUTIQUE_FABRICS = [
  '100% Egyptian Cotton',
  'Swiss Lawn (3-Piece)',
  'Pure Silk / Jacquard',
  'Chiffon Embroidered',
  'Linen Blend',
  'Winter Khaddar',
  'Stretch Denim',
  'Micro Velvet (Embroidered)',
  'Pure Kashmiri Pashmina',
  'Wash & Wear Boski',
  'Organza Tissue'
];

function getStorageKey(storeId?: string): string {
  return storeId ? `billmate_custom_colors_${storeId}` : 'billmate_custom_colors_global';
}

export function getCustomColors(storeId?: string): ColorSwatch[] {
  try {
    const scopedRaw = storeId ? localStorage.getItem(getStorageKey(storeId)) : null;
    const globalRaw = localStorage.getItem('billmate_custom_colors_global');
    const scoped: ColorSwatch[] = scopedRaw ? JSON.parse(scopedRaw) : [];
    const global: ColorSwatch[] = globalRaw ? JSON.parse(globalRaw) : [];
    const merged = new Map<string, ColorSwatch>();
    for (const item of [...global, ...scoped]) {
      if (item?.name && item?.hex) {
        merged.set(item.name.trim().toLowerCase(), {
          name: item.name.trim(),
          hex: item.hex,
          isCustom: true
        });
      }
    }
    return Array.from(merged.values());
  } catch {
    return [];
  }
}

export function addCustomColor(color: { name: string; hex: string }, storeId?: string): ColorSwatch[] {
  const cleanName = color.name.trim();
  const cleanHex = /^#[0-9A-Fa-f]{6}$/.test(color.hex) ? color.hex : '#6366f1';
  if (!cleanName) return getAllPaletteColors(storeId);

  const existing = getCustomColors(storeId).filter(
    (c) => c.name.toLowerCase() !== cleanName.toLowerCase()
  );
  const next: ColorSwatch[] = [...existing, { name: cleanName, hex: cleanHex, isCustom: true }];

  try {
    localStorage.setItem('billmate_custom_colors_global', JSON.stringify(next));
    if (storeId) {
      localStorage.setItem(getStorageKey(storeId), JSON.stringify(next));
    }
  } catch {
    // ignore storage quota errors
  }

  return getAllPaletteColors(storeId);
}

export function removeCustomColor(colorName: string, storeId?: string): ColorSwatch[] {
  const next = getCustomColors(storeId).filter(
    (c) => c.name.toLowerCase() !== colorName.trim().toLowerCase()
  );
  try {
    localStorage.setItem('billmate_custom_colors_global', JSON.stringify(next));
    if (storeId) {
      localStorage.setItem(getStorageKey(storeId), JSON.stringify(next));
    }
  } catch {
    // ignore
  }
  return getAllPaletteColors(storeId);
}

export function getAllPaletteColors(storeId?: string, extraVariants?: any[]): ColorSwatch[] {
  const map = new Map<string, ColorSwatch>();
  for (const std of STANDARD_BOUTIQUE_COLORS) {
    map.set(std.name.toLowerCase(), std);
  }
  for (const cust of getCustomColors(storeId)) {
    map.set(cust.name.toLowerCase(), cust);
  }
  if (Array.isArray(extraVariants)) {
    for (const v of extraVariants) {
      const cName = (v?.color || v?.variantName?.split('/')[1]?.trim() || '').trim();
      if (cName && cName !== 'Standard' && !map.has(cName.toLowerCase())) {
        map.set(cName.toLowerCase(), {
          name: cName,
          hex: resolveColorHex(cName, v?.colorHex),
          isCustom: true
        });
      }
    }
  }
  return Array.from(map.values());
}

export function resolveColorHex(colorName?: string, explicitHex?: string, palette?: ColorSwatch[]): string {
  if (explicitHex && /^#[0-9A-Fa-f]{3,8}$/.test(explicitHex)) {
    return explicitHex;
  }
  const clean = (colorName || '').trim().toLowerCase();
  if (!clean) return '#64748b';

  const list = palette || [...STANDARD_BOUTIQUE_COLORS, ...getCustomColors()];
  const exact = list.find((c) => c.name.toLowerCase() === clean);
  if (exact) return exact.hex;

  if (clean.includes('black') || clean.includes('obsidian')) return '#111827';
  if (clean.includes('off-white') || clean.includes('ivory') || clean.includes('cream')) return '#f8fafc';
  if (clean.includes('white')) return '#ffffff';
  if (clean.includes('navy')) return '#1e3a8a';
  if (clean.includes('sky') || clean.includes('ice')) return '#38bdf8';
  if (clean.includes('blue') || clean.includes('cobalt')) return '#2563eb';
  if (clean.includes('maroon') || clean.includes('burgundy') || clean.includes('crimson')) return '#881337';
  if (clean.includes('red') || clean.includes('ruby')) return '#dc2626';
  if (clean.includes('emerald') || clean.includes('bottle')) return '#065f46';
  if (clean.includes('olive') || clean.includes('sage') || clean.includes('pistachio')) return '#4d7c0f';
  if (clean.includes('green') || clean.includes('mint')) return '#10b981';
  if (clean.includes('mustard') || clean.includes('gold') || clean.includes('amber')) return '#d97706';
  if (clean.includes('yellow') || clean.includes('lemon')) return '#eab308';
  if (clean.includes('pink') || clean.includes('rose') || clean.includes('blush')) return '#db2777';
  if (clean.includes('purple') || clean.includes('plum') || clean.includes('lilac') || clean.includes('lavender')) return '#7c3aed';
  if (clean.includes('brown') || clean.includes('coffee') || clean.includes('camel') || clean.includes('beige')) return '#92400e';
  if (clean.includes('orange') || clean.includes('rust') || clean.includes('peach') || clean.includes('coral')) return '#ea580c';
  if (clean.includes('teal') || clean.includes('turquoise') || clean.includes('aqua')) return '#0d9488';
  if (clean.includes('grey') || clean.includes('gray') || clean.includes('charcoal') || clean.includes('silver')) return '#475569';

  return '#6366f1';
}

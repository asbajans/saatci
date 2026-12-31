import React from 'react';

export type TreatmentVisualType =
  | 'extraction'
  | 'implant'
  | 'zirconia'
  | 'crown'
  | 'filling'
  | 'root_canal'
  | 'veneer'
  | 'bridge'
  | 'whitening'
  | 'cleaning'
  | 'ortho'
  | 'prosthesis'
  | 'custom';

export type VisualTypeMeta = {
  type: TreatmentVisualType;
  label: string;
  shortCode: string;
  color: string;
  light: string;
  border: string;
  text: string;
};

export const VISUAL_TYPE_META: Record<TreatmentVisualType, VisualTypeMeta> = {
  extraction: {
    type: 'extraction',
    label: 'Çekim',
    shortCode: 'ÇEK',
    color: '#DC2626',
    light: '#FEF2F2',
    border: '#FCA5A5',
    text: '#991B1B',
  },
  implant: {
    type: 'implant',
    label: 'İmplant',
    shortCode: 'İMP',
    color: '#0F766E',
    light: '#F0FDFA',
    border: '#5EEAD4',
    text: '#115E59',
  },
  zirconia: {
    type: 'zirconia',
    label: 'Zirkon',
    shortCode: 'ZİR',
    color: '#0284C7',
    light: '#F0F9FF',
    border: '#7DD3FC',
    text: '#075985',
  },
  crown: {
    type: 'crown',
    label: 'Kaplama / Kron',
    shortCode: 'KRN',
    color: '#D97706',
    light: '#FFFBEB',
    border: '#FCD34D',
    text: '#92400E',
  },
  filling: {
    type: 'filling',
    label: 'Dolgu',
    shortCode: 'DLG',
    color: '#2563EB',
    light: '#EFF6FF',
    border: '#93C5FD',
    text: '#1E40AF',
  },
  root_canal: {
    type: 'root_canal',
    label: 'Kanal Tedavisi',
    shortCode: 'KNL',
    color: '#7C3AED',
    light: '#F5F3FF',
    border: '#C4B5FD',
    text: '#5B21B6',
  },
  veneer: {
    type: 'veneer',
    label: 'Lamina / Veneer',
    shortCode: 'LAM',
    color: '#0891B2',
    light: '#ECFEFF',
    border: '#67E8F9',
    text: '#155E75',
  },
  bridge: {
    type: 'bridge',
    label: 'Köprü',
    shortCode: 'KPR',
    color: '#EA580C',
    light: '#FFF7ED',
    border: '#FDBA74',
    text: '#9A3412',
  },
  whitening: {
    type: 'whitening',
    label: 'Beyazlatma',
    shortCode: 'BYZ',
    color: '#0EA5E9',
    light: '#F0F9FF',
    border: '#7DD3FC',
    text: '#0369A1',
  },
  cleaning: {
    type: 'cleaning',
    label: 'Diş Taşı / Bakım',
    shortCode: 'TMZ',
    color: '#059669',
    light: '#ECFDF5',
    border: '#6EE7B7',
    text: '#065F46',
  },
  ortho: {
    type: 'ortho',
    label: 'Ortodonti',
    shortCode: 'ORT',
    color: '#4F46E5',
    light: '#EEF2FF',
    border: '#A5B4FC',
    text: '#3730A3',
  },
  prosthesis: {
    type: 'prosthesis',
    label: 'Protez',
    shortCode: 'PRT',
    color: '#DB2777',
    light: '#FDF2F8',
    border: '#F9A8D4',
    text: '#9D174D',
  },
  custom: {
    type: 'custom',
    label: 'Diğer Tedavi',
    shortCode: 'TDV',
    color: '#475569',
    light: '#F8FAFC',
    border: '#CBD5E1',
    text: '#1E293B',
  },
};

export const VISUAL_TYPE_OPTIONS: VisualTypeMeta[] = [
  VISUAL_TYPE_META.implant,
  VISUAL_TYPE_META.extraction,
  VISUAL_TYPE_META.zirconia,
  VISUAL_TYPE_META.crown,
  VISUAL_TYPE_META.filling,
  VISUAL_TYPE_META.root_canal,
  VISUAL_TYPE_META.veneer,
  VISUAL_TYPE_META.bridge,
  VISUAL_TYPE_META.whitening,
  VISUAL_TYPE_META.cleaning,
  VISUAL_TYPE_META.ortho,
  VISUAL_TYPE_META.prosthesis,
  VISUAL_TYPE_META.custom,
];

const VALID_VISUAL_TYPES = new Set<string>(Object.keys(VISUAL_TYPE_META));

function normalizeTurkish(input: string): string {
  return input
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/Ş/g, 's')
    .replace(/ş/g, 's')
    .replace(/Ğ/g, 'g')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'u')
    .replace(/ü/g, 'u')
    .replace(/Ö/g, 'o')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'c')
    .replace(/ç/g, 'c')
    .toLowerCase();
}

export function detectTreatmentVisualType(
  text?: string | null,
  explicit?: string | null
): TreatmentVisualType {
  if (explicit && VALID_VISUAL_TYPES.has(explicit)) {
    return explicit as TreatmentVisualType;
  }
  const normalized = normalizeTurkish(text || '');
  if (!normalized) return 'custom';

  if (/(implant|vidali|all-on|all on|abutment|iyilesme basligi)/.test(normalized)) {
    return 'implant';
  }
  if (/(cekim|extraction|gomulu|yirmilik|kok cekimi)/.test(normalized)) {
    return 'extraction';
  }
  if (/(zirkon|zircon)/.test(normalized)) {
    return 'zirconia';
  }
  if (/(lamina|laminate|veneer|yaprak porselen|empress|e-max|emax|bonding)/.test(normalized)) {
    return 'veneer';
  }
  if (/(kopru|bridge|pontik)/.test(normalized)) {
    return 'bridge';
  }
  if (/(kanal|endodonti|root canal|retreatment|pulpa|devital)/.test(normalized)) {
    return 'root_canal';
  }
  if (/(dolgu|kompozit|amalgam|filling|inley|onley|inlay|onlay)/.test(normalized)) {
    return 'filling';
  }
  if (/(kaplama|kron|crown|porselen|metal destekli|monolitik)/.test(normalized)) {
    return 'crown';
  }
  if (/(beyazlatma|bleaching|whitening)/.test(normalized)) {
    return 'whitening';
  }
  if (/(detertraj|dis tasi|temizlik|kuretaj|periodont|polisaj|scaling)/.test(normalized)) {
    return 'cleaning';
  }
  if (/(ortodonti|braket|seffaf plak|invisalign|aligner|tel tedavisi)/.test(normalized)) {
    return 'ortho';
  }
  if (/(protez|total|parsiyel|iskelet|denture|damak)/.test(normalized)) {
    return 'prosthesis';
  }
  return 'custom';
}

export const TOOTH_NAMES_TR: Record<string, string> = {
  '18': 'Üst Sağ 3. Büyük Azı (Yirmilik)',
  '17': 'Üst Sağ 2. Büyük Azı',
  '16': 'Üst Sağ 1. Büyük Azı',
  '15': 'Üst Sağ 2. Küçük Azı',
  '14': 'Üst Sağ 1. Küçük Azı',
  '13': 'Üst Sağ Köpek Dişi (Kanin)',
  '12': 'Üst Sağ Yan Kesici',
  '11': 'Üst Sağ Orta Kesici',
  '21': 'Üst Sol Orta Kesici',
  '22': 'Üst Sol Yan Kesici',
  '23': 'Üst Sol Köpek Dişi (Kanin)',
  '24': 'Üst Sol 1. Küçük Azı',
  '25': 'Üst Sol 2. Küçük Azı',
  '26': 'Üst Sol 1. Büyük Azı',
  '27': 'Üst Sol 2. Büyük Azı',
  '28': 'Üst Sol 3. Büyük Azı (Yirmilik)',
  '48': 'Alt Sağ 3. Büyük Azı (Yirmilik)',
  '47': 'Alt Sağ 2. Büyük Azı',
  '46': 'Alt Sağ 1. Büyük Azı',
  '45': 'Alt Sağ 2. Küçük Azı',
  '44': 'Alt Sağ 1. Küçük Azı',
  '43': 'Alt Sağ Köpek Dişi (Kanin)',
  '42': 'Alt Sağ Yan Kesici',
  '41': 'Alt Sağ Orta Kesici',
  '31': 'Alt Sol Orta Kesici',
  '32': 'Alt Sol Yan Kesici',
  '33': 'Alt Sol Köpek Dişi (Kanin)',
  '34': 'Alt Sol 1. Küçük Azı',
  '35': 'Alt Sol 2. Küçük Azı',
  '36': 'Alt Sol 1. Büyük Azı',
  '37': 'Alt Sol 2. Büyük Azı',
  '38': 'Alt Sol 3. Büyük Azı (Yirmilik)',
};

export type ToothGeometry = {
  kind: 'molar' | 'premolar' | 'canine' | 'incisor';
  width: number;
  crownWidth: number;
  crownHeight: number;
  crownPath: string;
  rootPaths: string[];
  canalPaths: string[];
  fillingPath: string;
  veneerPath: string;
  highlightPath: string;
  gumCurveY: number;
};

/**
 * Local coordinate system per tooth (centered horizontally at x = 0):
 * - Neck / CEJ line is around y = 0
 * - Crown extends downward into y = 0..crownHeight (toward the occlusal midline for upper teeth)
 * - Roots extend upward into y = -62..0
 * Lower teeth reuse the same orientation via scale(1, -1) so crowns always face the center occlusal line
 * and roots always extend outward into the jawbone.
 */
export function getToothGeometry(toothNo: string): ToothGeometry {
  const quadrant = toothNo.charAt(0);
  const digit = toothNo.charAt(1);
  const isUpper = quadrant === '1' || quadrant === '2';

  // Upper Molars (3 roots: mesiobuccal, palatal, distobuccal)
  if (isUpper && (digit === '6' || digit === '7' || digit === '8')) {
    const scale = digit === '8' ? 0.9 : digit === '7' ? 0.96 : 1;
    const cw = Math.round(46 * scale);
    const ch = Math.round(38 * scale);
    return {
      kind: 'molar',
      width: Math.round(62 * scale),
      crownWidth: cw,
      crownHeight: ch,
      gumCurveY: -2,
      crownPath: `M ${-19 * scale} 0 C ${-23 * scale} ${8 * scale}, ${-24 * scale} ${26 * scale}, ${-18 * scale} ${35 * scale} C ${-13 * scale} ${40 * scale}, ${-6 * scale} ${39 * scale}, 0 ${35 * scale} C ${6 * scale} ${39 * scale}, ${13 * scale} ${40 * scale}, ${18 * scale} ${35 * scale} C ${24 * scale} ${26 * scale}, ${23 * scale} ${8 * scale}, ${19 * scale} 0 C ${10 * scale} ${-3 * scale}, ${-10 * scale} ${-3 * scale}, ${-19 * scale} 0 Z`,
      rootPaths: [
        // Palatal (center/longer)
        `M ${-9 * scale} ${-1} C ${-9 * scale} ${-24 * scale}, ${-6 * scale} ${-48 * scale}, 0 ${-58 * scale} C ${6 * scale} ${-48 * scale}, ${9 * scale} ${-24 * scale}, ${9 * scale} ${-1} Z`,
        // Left buccal
        `M ${-18 * scale} ${0} C ${-21 * scale} ${-18 * scale}, ${-19 * scale} ${-40 * scale}, ${-13 * scale} ${-50 * scale} C ${-8 * scale} ${-42 * scale}, ${-5 * scale} ${-22 * scale}, ${-4 * scale} ${-1} Z`,
        // Right buccal
        `M ${4 * scale} ${-1} C ${5 * scale} ${-22 * scale}, ${8 * scale} ${-42 * scale}, ${13 * scale} ${-50 * scale} C ${19 * scale} ${-40 * scale}, ${21 * scale} ${-18 * scale}, ${18 * scale} ${0} Z`,
      ],
      canalPaths: [
        `M ${-10 * scale} ${10 * scale} C ${-12 * scale} ${-10 * scale}, ${-13 * scale} ${-28 * scale}, ${-13 * scale} ${-46 * scale}`,
        `M 0 ${11 * scale} L 0 ${-53 * scale}`,
        `M ${10 * scale} ${10 * scale} C ${12 * scale} ${-10 * scale}, ${13 * scale} ${-28 * scale}, ${13 * scale} ${-46 * scale}`,
      ],
      fillingPath: `M ${-10 * scale} ${20 * scale} C ${-10 * scale} ${14 * scale}, ${-4 * scale} ${12 * scale}, 0 ${15 * scale} C ${4 * scale} ${12 * scale}, ${10 * scale} ${14 * scale}, ${10 * scale} ${20 * scale} C ${10 * scale} ${27 * scale}, ${4 * scale} ${29 * scale}, 0 ${26 * scale} C ${-4 * scale} ${29 * scale}, ${-10 * scale} ${27 * scale}, ${-10 * scale} ${20 * scale} Z`,
      veneerPath: `M ${-17 * scale} ${4 * scale} C ${-21 * scale} ${14 * scale}, ${-20 * scale} ${29 * scale}, ${-14 * scale} ${35 * scale} C ${-6 * scale} ${37 * scale}, ${6 * scale} ${37 * scale}, ${14 * scale} ${35 * scale} C ${20 * scale} ${29 * scale}, ${21 * scale} ${14 * scale}, ${17 * scale} ${4 * scale} C ${8 * scale} ${1 * scale}, ${-8 * scale} ${1 * scale}, ${-17 * scale} ${4 * scale} Z`,
      highlightPath: `M ${-11 * scale} ${9 * scale} Q ${-13 * scale} ${21 * scale} ${-8 * scale} ${28 * scale}`,
    };
  }

  // Lower Molars (2 distinct roots)
  if (!isUpper && (digit === '6' || digit === '7' || digit === '8')) {
    const scale = digit === '8' ? 0.9 : digit === '7' ? 0.96 : 1;
    const cw = Math.round(45 * scale);
    const ch = Math.round(37 * scale);
    return {
      kind: 'molar',
      width: Math.round(62 * scale),
      crownWidth: cw,
      crownHeight: ch,
      gumCurveY: -2,
      crownPath: `M ${-19 * scale} 0 C ${-23 * scale} ${9 * scale}, ${-24 * scale} ${26 * scale}, ${-17 * scale} ${34 * scale} C ${-11 * scale} ${39 * scale}, ${-4 * scale} ${38 * scale}, 0 ${34 * scale} C ${4 * scale} ${38 * scale}, ${11 * scale} ${39 * scale}, ${17 * scale} ${34 * scale} C ${24 * scale} ${26 * scale}, ${23 * scale} ${9 * scale}, ${19 * scale} 0 C ${9 * scale} ${-3 * scale}, ${-9 * scale} ${-3 * scale}, ${-19 * scale} 0 Z`,
      rootPaths: [
        // Left root
        `M ${-17 * scale} 0 C ${-18 * scale} ${-20 * scale}, ${-15 * scale} ${-43 * scale}, ${-9 * scale} ${-54 * scale} C ${-4 * scale} ${-44 * scale}, ${-2 * scale} ${-22 * scale}, ${-1 * scale} ${-4 * scale} L 0 ${-6 * scale} L 0 0 Z`,
        // Right root
        `M 0 0 L 0 ${-6 * scale} L ${1 * scale} ${-4 * scale} C ${2 * scale} ${-22 * scale}, ${4 * scale} ${-44 * scale}, ${9 * scale} ${-54 * scale} C ${15 * scale} ${-43 * scale}, ${18 * scale} ${-20 * scale}, ${17 * scale} 0 Z`,
      ],
      canalPaths: [
        `M ${-6 * scale} ${10 * scale} C ${-9 * scale} ${-8 * scale}, ${-10 * scale} ${-30 * scale}, ${-9 * scale} ${-50 * scale}`,
        `M ${6 * scale} ${10 * scale} C ${9 * scale} ${-8 * scale}, ${10 * scale} ${-30 * scale}, ${9 * scale} ${-50 * scale}`,
      ],
      fillingPath: `M ${-10 * scale} ${19 * scale} C ${-10 * scale} ${13 * scale}, ${-4 * scale} ${11 * scale}, 0 ${14 * scale} C ${4 * scale} ${11 * scale}, ${10 * scale} ${13 * scale}, ${10 * scale} ${19 * scale} C ${10 * scale} ${26 * scale}, ${4 * scale} ${28 * scale}, 0 ${25 * scale} C ${-4 * scale} ${28 * scale}, ${-10 * scale} ${26 * scale}, ${-10 * scale} ${19 * scale} Z`,
      veneerPath: `M ${-16 * scale} ${4 * scale} C ${-20 * scale} ${14 * scale}, ${-19 * scale} ${28 * scale}, ${-13 * scale} ${34 * scale} C ${-5 * scale} ${36 * scale}, ${5 * scale} ${36 * scale}, ${13 * scale} ${34 * scale} C ${19 * scale} ${28 * scale}, ${20 * scale} ${14 * scale}, ${16 * scale} ${4 * scale} C ${8 * scale} ${1 * scale}, ${-8 * scale} ${1 * scale}, ${-16 * scale} ${4 * scale} Z`,
      highlightPath: `M ${-11 * scale} ${9 * scale} Q ${-13 * scale} ${20 * scale} ${-8 * scale} ${27 * scale}`,
    };
  }

  // Upper 1st Premolar (14, 24) - bifurcated double root
  if (isUpper && digit === '4') {
    return {
      kind: 'premolar',
      width: 49,
      crownWidth: 30,
      crownHeight: 38,
      gumCurveY: -2,
      crownPath:
        'M -12 0 C -16 8, -17 24, -12 34 C -7 40, -3 40, 0 38 C 3 40, 7 40, 12 34 C 17 24, 16 8, 12 0 C 6 -3, -6 -3, -12 0 Z',
      rootPaths: [
        'M -11 0 C -12 -20, -10 -42, -5 -52 C -1 -42, 0 -22, 0 -4 Z',
        'M 0 -4 C 0 -22, 1 -42, 5 -52 C 10 -42, 12 -20, 11 0 Z',
      ],
      canalPaths: [
        'M -3 11 C -5 -8, -6 -30, -5 -48',
        'M 3 11 C 5 -8, 6 -30, 5 -48',
      ],
      fillingPath:
        'M -7 21 C -7 15, -3 12, 0 12 C 3 12, 7 15, 7 21 C 7 27, 3 30, 0 30 C -3 30, -7 27, -7 21 Z',
      veneerPath:
        'M -10 4 C -14 14, -14 27, -9 34 C -4 37, 4 37, 9 34 C 14 27, 14 14, 10 4 C 5 1, -5 1, -10 4 Z',
      highlightPath: 'M -6 10 Q -8 21 -4 29',
    };
  }

  // Premolars (15, 25, 44, 45, 34, 35) - single root bicuspid
  if (digit === '4' || digit === '5') {
    return {
      kind: 'premolar',
      width: 47,
      crownWidth: 29,
      crownHeight: 38,
      gumCurveY: -2,
      crownPath:
        'M -11.5 0 C -15.5 9, -16 25, -11 34 C -6 40, -2.5 40, 0 38 C 2.5 40, 6 40, 11 34 C 16 25, 15.5 9, 11.5 0 C 6 -3, -6 -3, -11.5 0 Z',
      rootPaths: [
        'M -10 0 C -10 -22, -6 -44, 0 -54 C 6 -44, 10 -22, 10 0 Z',
      ],
      canalPaths: ['M 0 11 L 0 -49'],
      fillingPath:
        'M -7 20 C -7 14, -3 12, 0 12 C 3 12, 7 14, 7 20 C 7 26, 3 29, 0 29 C -3 29, -7 26, -7 20 Z',
      veneerPath:
        'M -9.5 4 C -13.5 14, -13 27, -8.5 34 C -4 37, 4 37, 8.5 34 C 13 27, 13.5 14, 9.5 4 C 4.5 1, -4.5 1, -9.5 4 Z',
      highlightPath: 'M -6 10 Q -7.5 21 -4 28',
    };
  }

  // Canines (13, 23, 43, 33) - pointed cusp + long single root
  if (digit === '3') {
    const ch = isUpper ? 42 : 40;
    return {
      kind: 'canine',
      width: 45,
      crownWidth: 28,
      crownHeight: ch,
      gumCurveY: -2,
      crownPath: `M -11 0 C -14 10, -14.5 26, -9 35 C -4 41, -1.5 44, 0 44 C 1.5 44, 4 41, 9 35 C 14.5 26, 14 10, 11 0 C 5 -3, -5 -3, -11 0 Z`,
      rootPaths: [
        `M -9.5 0 C -9.5 -24, -6 -49, 0 -61 C 6 -49, 9.5 -24, 9.5 0 Z`,
      ],
      canalPaths: ['M 0 12 L 0 -56'],
      fillingPath:
        'M -6 21 C -6 15, -3 12, 0 12 C 3 12, 6 15, 6 21 C 6 27, 3 31, 0 31 C -3 31, -6 27, -6 21 Z',
      veneerPath:
        'M -9 4 C -12.5 14, -12 28, -7.5 35 C -3 40, 3 40, 7.5 35 C 12 28, 12.5 14, 9 4 C 4.5 1, -4.5 1, -9 4 Z',
      highlightPath: 'M -5 10 Q -6.5 22 -3.5 32',
    };
  }

  // Upper Central Incisors (11, 21) - broad shovel crown
  if (isUpper && digit === '1') {
    return {
      kind: 'incisor',
      width: 49,
      crownWidth: 32,
      crownHeight: 41,
      gumCurveY: -2,
      crownPath:
        'M -12.5 0 C -16 10, -16.5 28, -13.5 38 C -11 42, 11 42, 13.5 38 C 16.5 28, 16 10, 12.5 0 C 6 -3, -6 -3, -12.5 0 Z',
      rootPaths: ['M -10.5 0 C -10 -22, -6 -46, 0 -55 C 6 -46, 10 -22, 10.5 0 Z'],
      canalPaths: ['M 0 12 L 0 -50'],
      fillingPath:
        'M -7 23 C -7 17, -3.5 14, 0 14 C 3.5 14, 7 17, 7 23 C 7 29, 3.5 32, 0 32 C -3.5 32, -7 29, -7 23 Z',
      veneerPath:
        'M -11 4 C -14 14, -14 29, -11.5 37 C -8 40, 8 40, 11.5 37 C 14 29, 14 14, 11 4 C 5 1, -5 1, -11 4 Z',
      highlightPath: 'M -7 9 Q -8.5 22 -5.5 33',
    };
  }

  // Upper Lateral Incisors (12, 22)
  if (isUpper && digit === '2') {
    return {
      kind: 'incisor',
      width: 41,
      crownWidth: 25,
      crownHeight: 38,
      gumCurveY: -2,
      crownPath:
        'M -10 0 C -13 9, -13.5 26, -10.5 35 C -8 39, 8 39, 10.5 35 C 13.5 26, 13 9, 10 0 C 5 -2.5, -5 -2.5, -10 0 Z',
      rootPaths: ['M -8.5 0 C -8.5 -21, -5 -44, 0 -52 C 5 -44, 8.5 -21, 8.5 0 Z'],
      canalPaths: ['M 0 11 L 0 -47'],
      fillingPath:
        'M -5.5 21 C -5.5 16, -2.5 13, 0 13 C 2.5 13, 5.5 16, 5.5 21 C 5.5 26, 2.5 29, 0 29 C -2.5 29, -5.5 26, -5.5 21 Z',
      veneerPath:
        'M -8.5 4 C -11 13, -11 27, -8.5 34 C -5.5 37, 5.5 37, 8.5 34 C 11 27, 11 13, 8.5 4 C 4 1, -4 1, -8.5 4 Z',
      highlightPath: 'M -5 9 Q -6 21 -3.5 30',
    };
  }

  // Lower Incisors (42, 41, 31, 32) - slim anatomical incisors
  return {
    kind: 'incisor',
    width: 37,
    crownWidth: 22,
    crownHeight: 37,
    gumCurveY: -2,
    crownPath:
      'M -8.5 0 C -11 9, -11.5 26, -9.5 35 C -7.5 38.5, 7.5 38.5, 9.5 35 C 11.5 26, 11 9, 8.5 0 C 4 -2, -4 -2, -8.5 0 Z',
    rootPaths: ['M -7 0 C -7 -20, -4 -42, 0 -50 C 4 -42, 7 -20, 7 0 Z'],
    canalPaths: ['M 0 11 L 0 -45'],
    fillingPath:
      'M -5 21 C -5 16, -2.5 13, 0 13 C 2.5 13, 5 16, 5 21 C 5 26, 2.5 29, 0 29 C -2.5 29, -5 26, -5 21 Z',
    veneerPath:
      'M -7 4 C -9.5 13, -9.5 27, -7.5 34 C -5 36.5, 5 36.5, 7.5 34 C 9.5 27, 9.5 13, 7 4 C 3.5 1.5, -3.5 1.5, -7 4 Z',
    highlightPath: 'M -4 9 Q -5 21 -3 30',
  };
}

export type VisualTreatmentMiniIconProps = {
  visualType: TreatmentVisualType;
  size?: number;
  accentColor?: string;
  className?: string;
};

/**
 * Compact tooth-treatment icon rendered with React.createElement so this file remains pure .ts.
 */
export const VisualTreatmentMiniIcon: React.FC<VisualTreatmentMiniIconProps> = ({
  visualType,
  size = 24,
  accentColor,
  className,
}) => {
  const h = React.createElement;
  const meta = VISUAL_TYPE_META[visualType] || VISUAL_TYPE_META.custom;
  const color = visualType === 'custom' && accentColor ? accentColor : meta.color;

  const baseTooth = (fill = '#FFFFFF', stroke = '#94A3B8', opacity = 1) =>
    h(
      'g',
      { opacity },
      h('path', {
        d: 'M7 11 C7 5, 11 4, 12 6 C13 4, 17 5, 17 11 C17 14, 16 17, 14.5 17 C13.5 17, 13 15, 12 15 C11 15, 10.5 17, 9.5 17 C8 17, 7 14, 7 11 Z',
        fill,
        stroke,
        strokeWidth: 1.4,
        strokeLinejoin: 'round',
      }),
      h('path', {
        d: 'M8.7 16.5 L9.3 21 C9.5 21.8, 10.6 21.8, 10.9 21 L12 17.5 L13.1 21 C13.4 21.8, 14.5 21.8, 14.7 21 L15.3 16.5',
        fill: '#F5EDE0',
        stroke: '#CBBBA5',
        strokeWidth: 1.1,
        strokeLinejoin: 'round',
      })
    );

  let content: React.ReactNode;

  switch (visualType) {
    case 'extraction':
      content = h(
        React.Fragment,
        null,
        baseTooth('#FFFFFF', '#94A3B8', 0.45),
        h('path', {
          d: 'M5 5 L19 19 M19 5 L5 19',
          stroke: '#FFFFFF',
          strokeWidth: 4.2,
          strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M5 5 L19 19 M19 5 L5 19',
          stroke: '#DC2626',
          strokeWidth: 2.5,
          strokeLinecap: 'round',
        })
      );
      break;

    case 'implant':
      content = h(
        React.Fragment,
        null,
        // Crown cap
        h('path', {
          d: 'M7 8 C7 4.2, 10.8 3.5, 12 5 C13.2 3.5, 17 4.2, 17 8 C17 10.5, 15.8 11.8, 14.2 12 L9.8 12 C8.2 11.8, 7 10.5, 7 8 Z',
          fill: '#CCFBF1',
          stroke: '#0F766E',
          strokeWidth: 1.3,
        }),
        // Abutment collar
        h('rect', {
          x: 9.8,
          y: 12,
          width: 4.4,
          height: 2.2,
          rx: 0.6,
          fill: '#64748B',
          stroke: '#334155',
          strokeWidth: 0.8,
        }),
        // Threaded titanium screw
        h('path', {
          d: 'M9.6 14.2 L14.4 14.2 L13.5 21.5 L12 22.3 L10.5 21.5 Z',
          fill: '#94A3B8',
          stroke: '#334155',
          strokeWidth: 1,
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M9.5 16.2 L14.5 15.6 M9.8 18.2 L14.2 17.6 M10.2 20.1 L13.8 19.5',
          stroke: '#0F766E',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
        })
      );
      break;

    case 'zirconia':
      content = h(
        React.Fragment,
        null,
        baseTooth('#38BDF8', '#0284C7', 1),
        h('path', {
          d: 'M9.2 8.2 Q8.5 11 9.6 13.5',
          stroke: '#E0F2FE',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          fill: 'none',
        }),
        h('circle', { cx: 14.8, cy: 7.4, r: 1.1, fill: '#FFFFFF' })
      );
      break;

    case 'crown':
      content = h(
        React.Fragment,
        null,
        baseTooth('#FBBF24', '#B45309', 1),
        h('path', {
          d: 'M9.2 8.2 Q8.5 11 9.6 13.5',
          stroke: '#FEF3C7',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          fill: 'none',
        })
      );
      break;

    case 'filling':
      content = h(
        React.Fragment,
        null,
        baseTooth('#FFFFFF', '#64748B', 1),
        h('ellipse', {
          cx: 12,
          cy: 9.8,
          rx: 3.1,
          ry: 2.3,
          fill: '#2563EB',
          stroke: '#1E40AF',
          strokeWidth: 0.9,
        }),
        h('circle', { cx: 11.1, cy: 9.1, r: 0.7, fill: '#BFDBFE' })
      );
      break;

    case 'root_canal':
      content = h(
        React.Fragment,
        null,
        baseTooth('#FFFFFF', '#7C3AED', 1),
        h('circle', { cx: 12, cy: 10.5, r: 1.8, fill: '#7C3AED' }),
        h('path', {
          d: 'M11.3 11.5 L10 20.6 M12.7 11.5 L14 20.6',
          stroke: '#7C3AED',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
        })
      );
      break;

    case 'veneer':
      content = h(
        React.Fragment,
        null,
        baseTooth('#ECFEFF', '#0891B2', 1),
        h('path', {
          d: 'M8 8.2 C9.5 6.8, 14.5 6.8, 16 8.2 C16.3 11.5, 15.6 14.5, 14.2 15.4 L9.8 15.4 C8.4 14.5, 7.7 11.5, 8 8.2 Z',
          fill: 'none',
          stroke: '#06B6D4',
          strokeWidth: 1.8,
        }),
        h('path', {
          d: 'M9.8 9 L9.8 13.6',
          stroke: '#FFFFFF',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        })
      );
      break;

    case 'bridge':
      content = h(
        React.Fragment,
        null,
        h('rect', {
          x: 2.5,
          y: 8.8,
          width: 19,
          height: 3.4,
          rx: 1.4,
          fill: '#FDBA74',
          stroke: '#EA580C',
          strokeWidth: 1,
        }),
        h('rect', {
          x: 3.5,
          y: 6.2,
          width: 5.8,
          height: 8.6,
          rx: 2,
          fill: '#FB923C',
          stroke: '#9A3412',
          strokeWidth: 1.1,
        }),
        h('rect', {
          x: 9.2,
          y: 6.8,
          width: 5.6,
          height: 7.4,
          rx: 1.8,
          fill: '#FED7AA',
          stroke: '#EA580C',
          strokeWidth: 1.1,
        }),
        h('rect', {
          x: 14.7,
          y: 6.2,
          width: 5.8,
          height: 8.6,
          rx: 2,
          fill: '#FB923C',
          stroke: '#9A3412',
          strokeWidth: 1.1,
        }),
        h('path', {
          d: 'M5.2 14.8 L5.6 19.8 M7.6 14.8 L7.2 19.8 M16.4 14.8 L16.8 19.8 M18.8 14.8 L18.4 19.8',
          stroke: '#CBBBA5',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        })
      );
      break;

    case 'whitening':
      content = h(
        React.Fragment,
        null,
        baseTooth('#F0F9FF', '#0EA5E9', 1),
        h('path', {
          d: 'M18.2 3.2 L18.8 5.2 L20.8 5.8 L18.8 6.4 L18.2 8.4 L17.6 6.4 L15.6 5.8 L17.6 5.2 Z',
          fill: '#0EA5E9',
        }),
        h('path', {
          d: 'M5.2 5.2 L5.6 6.4 L6.8 6.8 L5.6 7.2 L5.2 8.4 L4.8 7.2 L3.6 6.8 L4.8 6.4 Z',
          fill: '#38BDF8',
        })
      );
      break;

    case 'cleaning':
      content = h(
        React.Fragment,
        null,
        baseTooth('#FFFFFF', '#059669', 1),
        h('path', {
          d: 'M5.5 16 Q9 14.2 12 16 Q15 17.8 18.5 16',
          fill: 'none',
          stroke: '#059669',
          strokeWidth: 2,
          strokeLinecap: 'round',
        }),
        h('circle', { cx: 17.5, cy: 7.5, r: 1.4, fill: '#34D399' }),
        h('circle', { cx: 6.5, cy: 7.5, r: 1, fill: '#6EE7B7' })
      );
      break;

    case 'ortho':
      content = h(
        React.Fragment,
        null,
        baseTooth('#FFFFFF', '#64748B', 1),
        h('line', {
          x1: 3,
          y1: 10.6,
          x2: 21,
          y2: 10.6,
          stroke: '#4F46E5',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
        }),
        h('rect', {
          x: 9.4,
          y: 8.2,
          width: 5.2,
          height: 4.8,
          rx: 0.9,
          fill: '#6366F1',
          stroke: '#312E81',
          strokeWidth: 1,
        }),
        h('line', { x1: 12, y1: 8.6, x2: 12, y2: 12.6, stroke: '#E0E7FF', strokeWidth: 0.9 })
      );
      break;

    case 'prosthesis':
      content = h(
        React.Fragment,
        null,
        h('path', {
          d: 'M4 13.5 C4 9.5, 20 9.5, 20 13.5 L20 17.2 C20 19.2, 4 19.2, 4 17.2 Z',
          fill: '#FBCFE8',
          stroke: '#DB2777',
          strokeWidth: 1.3,
        }),
        h('rect', { x: 6, y: 7.2, width: 3.4, height: 5.4, rx: 1.2, fill: '#FFFFFF', stroke: '#94A3B8', strokeWidth: 1 }),
        h('rect', { x: 10.3, y: 6.6, width: 3.4, height: 6, rx: 1.2, fill: '#FFFFFF', stroke: '#94A3B8', strokeWidth: 1 }),
        h('rect', { x: 14.6, y: 7.2, width: 3.4, height: 5.4, rx: 1.2, fill: '#FFFFFF', stroke: '#94A3B8', strokeWidth: 1 })
      );
      break;

    default:
      content = h(
        React.Fragment,
        null,
        baseTooth(color, '#334155', 0.92),
        h('circle', { cx: 12, cy: 10.2, r: 2, fill: '#FFFFFF', opacity: 0.85 })
      );
      break;
  }

  return h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      className,
      'aria-hidden': true,
    },
    content
  );
};

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { money } from '../lib/format';
import {
  TOOTH_NAMES_TR,
  TreatmentVisualType,
  VISUAL_TYPE_META,
  VISUAL_TYPE_OPTIONS,
  VisualTreatmentMiniIcon,
  detectTreatmentVisualType,
  getToothGeometry,
} from '../lib/dentalVisuals';

export type TreatmentColor = {
  hex: string;
  light: string;
  border: string;
  text: string;
};

export const TREATMENT_COLORS: TreatmentColor[] = [
  { hex: '#2563EB', light: '#EFF6FF', border: '#93C5FD', text: '#1E40AF' },
  { hex: '#059669', light: '#ECFDF5', border: '#6EE7B7', text: '#065F46' },
  { hex: '#D97706', light: '#FFFBEB', border: '#FCD34D', text: '#92400E' },
  { hex: '#7C3AED', light: '#F5F3FF', border: '#C4B5FD', text: '#5B21B6' },
  { hex: '#E11D48', light: '#FFF1F2', border: '#FDA4AF', text: '#9F1239' },
  { hex: '#0891B2', light: '#ECFEFF', border: '#67E8F9', text: '#155E75' },
  { hex: '#EA580C', light: '#FFF7ED', border: '#FDBA74', text: '#9A3412' },
  { hex: '#4F46E5', light: '#EEF2FF', border: '#A5B4FC', text: '#3730A3' },
  { hex: '#0D9488', light: '#F0FDFA', border: '#5EEAD4', text: '#115E59' },
  { hex: '#C026D3', light: '#FDF4FF', border: '#F0ABFC', text: '#86198F' },
  { hex: '#65A30D', light: '#F7FEE7', border: '#BEF264', text: '#3F6212' },
  { hex: '#DC2626', light: '#FEF2F2', border: '#FCA5A5', text: '#991B1B' },
  { hex: '#0284C7', light: '#F0F9FF', border: '#7DD3FC', text: '#075985' },
  { hex: '#9333EA', light: '#FAF5FF', border: '#D8B4FE', text: '#6B21A8' },
  { hex: '#B45309', light: '#FFFBEB', border: '#FDE68A', text: '#78350F' },
  { hex: '#475569', light: '#F8FAFC', border: '#CBD5E1', text: '#1E293B' },
];

export const UPPER_TEETH = [
  '18', '17', '16', '15', '14', '13', '12', '11',
  '21', '22', '23', '24', '25', '26', '27', '28',
];

export const LOWER_TEETH = [
  '48', '47', '46', '45', '44', '43', '42', '41',
  '31', '32', '33', '34', '35', '36', '37', '38',
];

const UPPER_ANTERIOR_6 = ['13', '12', '11', '21', '22', '23'];
const LOWER_ANTERIOR_6 = ['43', '42', '41', '31', '32', '33'];

const VALID_TEETH = new Set([...UPPER_TEETH, ...LOWER_TEETH]);

const SUGGESTED_VISUAL_ORDER: TreatmentVisualType[] = [
  'implant',
  'extraction',
  'zirconia',
  'filling',
  'root_canal',
  'veneer',
  'crown',
  'bridge',
  'cleaning',
];

export type ChartPlanItem = {
  toothNo?: string | null;
  serviceId?: string | null;
  treatment: string;
  price: string | number;
  quantity: number;
  visualType?: string | null;
  isCompleted?: boolean;
  service?: { visualType?: string | null } | null;
};

export type TreatmentColorLegendEntry = {
  key: string;
  treatment: string;
  color: TreatmentColor;
  visualType: TreatmentVisualType;
  teeth: string[];
  count: number;
  totalPrice: number;
};

export type ToothAssignment = {
  color: TreatmentColor;
  treatment: string;
  visualType: TreatmentVisualType;
  itemIndex: number;
  price: number;
  quantity: number;
  serviceId?: string | null;
  isCompleted?: boolean;
};

export type CatalogServiceOption = {
  id: string;
  category: string;
  name: string;
  code?: string | null;
  price: string | number;
  vatRate?: string | number | null;
  tariffItemId?: string | null;
  isFavorite?: boolean;
  visualType?: string | null;
};

export function getItemColorKey(item: { serviceId?: string | null; treatment?: string | null }): string {
  const sid = (item.serviceId || '').trim();
  if (sid) return sid;
  return (item.treatment || '').trim().toLowerCase();
}

export function parseToothNumbers(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,;/]+/)
    .map((part) => part.trim())
    .filter((code) => VALID_TEETH.has(code));
}

function visualTypeToColor(visualType: TreatmentVisualType): TreatmentColor {
  const meta = VISUAL_TYPE_META[visualType];
  return {
    hex: meta.color,
    light: meta.light,
    border: meta.border,
    text: meta.text,
  };
}

export function buildTreatmentColorSummary(items: ChartPlanItem[]) {
  const colorByKey = new Map<string, TreatmentColor>();
  const visualByKey = new Map<string, TreatmentVisualType>();
  const legendMap = new Map<string, TreatmentColorLegendEntry>();
  const teethMap = new Map<string, ToothAssignment[]>();
  let nextCustomColorIndex = 0;

  items.forEach((item, itemIndex) => {
    const label = (item.treatment || '').trim();
    const key = getItemColorKey(item);
    if (!key || !label) return;

    const visualType = detectTreatmentVisualType(
      label,
      item.visualType || item.service?.visualType || null
    );

    let color = colorByKey.get(key);
    if (!color) {
      if (visualType !== 'custom') {
        color = visualTypeToColor(visualType);
      } else {
        color = TREATMENT_COLORS[nextCustomColorIndex % TREATMENT_COLORS.length];
        nextCustomColorIndex += 1;
      }
      colorByKey.set(key, color);
      visualByKey.set(key, visualType);
    }

    const teeth = parseToothNumbers(item.toothNo);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const unitPrice = Number(item.price) || 0;
    const subtotal = unitPrice * qty;

    const existing = legendMap.get(key);
    if (existing) {
      existing.count += qty;
      existing.totalPrice += subtotal;
      teeth.forEach((t) => {
        if (!existing.teeth.includes(t)) existing.teeth.push(t);
      });
    } else {
      legendMap.set(key, {
        key,
        treatment: label,
        color,
        visualType,
        teeth: [...teeth],
        count: qty,
        totalPrice: subtotal,
      });
    }

    teeth.forEach((toothNo) => {
      const list = teethMap.get(toothNo) || [];
      list.push({
        color,
        treatment: label,
        visualType,
        itemIndex,
        price: unitPrice,
        quantity: qty,
        serviceId: item.serviceId || null,
        isCompleted: Boolean(item.isCompleted),
      });
      teethMap.set(toothNo, list);
    });
  });

  const legend = Array.from(legendMap.values()).map((entry) => ({
    ...entry,
    teeth: entry.teeth.sort((a, b) => Number(a) - Number(b)),
  }));

  return { colorByKey, visualByKey, legend, teethMap };
}

// Compute horizontal positions for all 16 teeth centered inside viewBox="0 0 1040 410"
const VIEWBOX_WIDTH = 1040;
const MIDLINE_X = VIEWBOX_WIDTH / 2;
const MIDLINE_GAP = 14;
const TOOTH_GAP = 7;

type ArchSlot = {
  toothNo: string;
  x: number;
  width: number;
  crownWidth: number;
  isUpper: boolean;
  index: number;
};

function computeHorizontalArch(teeth: string[], isUpper: boolean): ArchSlot[] {
  const geoms = teeth.map((t) => getToothGeometry(t));
  const leftWidths = geoms.slice(0, 8).map((g) => g.width);
  const rightWidths = geoms.slice(8).map((g) => g.width);

  const leftTotal = leftWidths.reduce((s, w) => s + w, 0) + TOOTH_GAP * 7;
  const rightTotal = rightWidths.reduce((s, w) => s + w, 0) + TOOTH_GAP * 7;

  // Target width for each half inside 1040px canvas (leaving ~74px side margins for labels)
  const availableHalf = VIEWBOX_WIDTH / 2 - 68 - MIDLINE_GAP / 2;
  const scale = Math.min(1.06, availableHalf / Math.max(leftTotal, rightTotal));

  const slots: ArchSlot[] = [];

  // Place left side (right-to-left from midline so 11/41 hugs midline)
  let cursor = MIDLINE_X - MIDLINE_GAP / 2;
  for (let i = 7; i >= 0; i -= 1) {
    const w = leftWidths[i] * scale;
    const cx = cursor - w / 2;
    slots[i] = {
      toothNo: teeth[i],
      x: cx,
      width: w,
      crownWidth: geoms[i].crownWidth * scale,
      isUpper,
      index: i,
    };
    cursor -= w + TOOTH_GAP * scale;
  }

  // Place right side (left-to-right from midline so 21/31 hugs midline)
  cursor = MIDLINE_X + MIDLINE_GAP / 2;
  for (let i = 8; i < 16; i += 1) {
    const w = rightWidths[i - 8] * scale;
    const cx = cursor + w / 2;
    slots[i] = {
      toothNo: teeth[i],
      x: cx,
      width: w,
      crownWidth: geoms[i].crownWidth * scale,
      isUpper,
      index: i,
    };
    cursor += w + TOOTH_GAP * scale;
  }

  return slots;
}

const UPPER_SLOTS = computeHorizontalArch(UPPER_TEETH, true);
const LOWER_SLOTS = computeHorizontalArch(LOWER_TEETH, false);

// Vertical anchors inside viewBox="0 0 1040 410"
const UPPER_CEJ_Y = 114;
const UPPER_NUM_Y = 180;
const MIDLINE_Y = 205;
const LOWER_NUM_Y = 230;
const LOWER_CEJ_Y = 296;

function pickPrimaryBadge(assignments: ToothAssignment[]): {
  label: string;
  color: string;
  textColor: string;
  bgColor: string;
  borderColor: string;
} {
  const priority: TreatmentVisualType[] = [
    'implant',
    'bridge',
    'zirconia',
    'crown',
    'veneer',
    'extraction',
    'root_canal',
    'filling',
    'ortho',
    'prosthesis',
    'whitening',
    'cleaning',
    'custom',
  ];
  const sorted = [...assignments].sort(
    (a, b) => priority.indexOf(a.visualType) - priority.indexOf(b.visualType)
  );
  const primary = sorted[0];
  const meta = VISUAL_TYPE_META[primary.visualType];
  const extra = assignments.length - 1;
  const code = meta.shortCode;
  return {
    label: extra > 0 ? `${code}+${extra}` : code,
    color: primary.color.hex,
    textColor: primary.color.text,
    bgColor: primary.color.light,
    borderColor: primary.color.border,
  };
}

type ToothGraphicProps = {
  slot: ArchSlot;
  assignments: ToothAssignment[];
  isSelected: boolean;
  isHighlighted: boolean;
  readOnly: boolean;
  printMode: boolean;
  hasBrush: boolean;
  brushAlreadyOnTooth: boolean;
  idPrefix: string;
  onClickTooth?: (toothNo: string, e: React.MouseEvent) => void;
  onHover?: (toothNo: string | null) => void;
};

const ToothGraphic: React.FC<ToothGraphicProps> = ({
  slot,
  assignments,
  isSelected,
  isHighlighted,
  readOnly,
  printMode,
  hasBrush,
  brushAlreadyOnTooth,
  idPrefix,
  onClickTooth,
  onHover,
}) => {
  const geom = getToothGeometry(slot.toothNo);
  const isUpper = slot.isUpper;
  const cejY = isUpper ? UPPER_CEJ_Y : LOWER_CEJ_Y;
  const numY = isUpper ? UPPER_NUM_Y : LOWER_NUM_Y;
  const badgeY = isUpper ? 28 : 382;

  const visualSet = new Set(assignments.map((a) => a.visualType));
  const hasTreatment = assignments.length > 0;
  const hasExtraction = visualSet.has('extraction');
  const hasImplant = visualSet.has('implant');
  const hasZirconia = visualSet.has('zirconia');
  const hasCrown = visualSet.has('crown');
  const hasBridge = visualSet.has('bridge');
  const hasVeneer = visualSet.has('veneer');
  const hasRootCanal = visualSet.has('root_canal');
  const hasFilling = visualSet.has('filling');
  const hasWhitening = visualSet.has('whitening');
  const hasCleaning = visualSet.has('cleaning');
  const hasOrtho = visualSet.has('ortho');
  const hasProsthesis = visualSet.has('prosthesis');
  const customAssignment = assignments.find((a) => a.visualType === 'custom');

  const hasRestorativeCrown = hasZirconia || hasCrown || hasBridge;
  const extractionOnly = hasExtraction && !hasImplant;
  const allCompleted = readOnly && hasTreatment && assignments.every((a) => a.isCompleted);

  let crownFill = `url(#${idPrefix}-enamel)`;
  let crownStroke = '#94A3B8';
  let crownStrokeWidth = 1.25;

  if (hasZirconia) {
    crownFill = `url(#${idPrefix}-zirconia)`;
    crownStroke = '#0284C7';
    crownStrokeWidth = 1.5;
  } else if (hasBridge) {
    crownFill = `url(#${idPrefix}-bridge)`;
    crownStroke = '#C2410C';
    crownStrokeWidth = 1.5;
  } else if (hasCrown) {
    crownFill = `url(#${idPrefix}-crown)`;
    crownStroke = '#B45309';
    crownStrokeWidth = 1.5;
  } else if (hasVeneer) {
    crownFill = `url(#${idPrefix}-veneer)`;
    crownStroke = '#0891B2';
    crownStrokeWidth = 1.8;
  } else if (hasWhitening) {
    crownFill = `url(#${idPrefix}-whitening)`;
    crownStroke = '#0EA5E9';
    crownStrokeWidth = 1.4;
  } else if (hasImplant && !hasRestorativeCrown) {
    crownFill = '#ECFDF5';
    crownStroke = '#0F766E';
    crownStrokeWidth = 1.3;
  } else if (customAssignment && !hasFilling && !hasRootCanal && !hasCleaning && !hasOrtho && !hasProsthesis && !hasExtraction) {
    crownFill = customAssignment.color.light;
    crownStroke = customAssignment.color.hex;
    crownStrokeWidth = 1.6;
  }

  if (isSelected || isHighlighted) {
    crownStroke = '#2563EB';
    crownStrokeWidth = 2.1;
  }

  const badge = hasTreatment ? pickPrimaryBadge(assignments) : null;
  const tooltip = hasTreatment
    ? `Diş ${slot.toothNo} (${TOOTH_NAMES_TR[slot.toothNo] || ''}): ${assignments
        .map((a) => `${a.treatment} (${money(a.price * a.quantity)})`)
        .join(' | ')}`
    : `Diş ${slot.toothNo} — ${TOOTH_NAMES_TR[slot.toothNo] || ''} ${
        readOnly ? '' : '(Tıklayarak hizmet atayın)'
      }`;

  const scaleFactor = slot.width / geom.width;

  return (
    <g
      onClick={readOnly ? undefined : (e) => onClickTooth?.(slot.toothNo, e)}
      onMouseEnter={() => onHover?.(slot.toothNo)}
      onMouseLeave={() => onHover?.(null)}
      className={readOnly ? 'transition-opacity' : 'cursor-pointer group'}
    >
      <title>{tooltip}</title>

      {/* Subtle hover / selection lane highlight */}
      <rect
        x={slot.x - slot.width / 2 + 1}
        y={isUpper ? 14 : MIDLINE_Y + 4}
        width={slot.width - 2}
        height={isUpper ? MIDLINE_Y - 18 : 192}
        rx={9}
        fill={
          isSelected
            ? 'rgba(37, 99, 235, 0.09)'
            : isHighlighted
              ? 'rgba(14, 165, 233, 0.11)'
              : hasBrush && brushAlreadyOnTooth
                ? 'rgba(15, 118, 110, 0.09)'
                : 'transparent'
        }
        stroke={
          isSelected
            ? '#3B82F6'
            : isHighlighted
              ? '#0EA5E9'
              : 'transparent'
        }
        strokeWidth={isSelected || isHighlighted ? 1.5 : 0}
        strokeDasharray={isHighlighted && !isSelected ? '4 3' : undefined}
        className={readOnly ? '' : 'transition-colors group-hover:fill-blue-50/70'}
      />

      {/* Anatomical tooth positioned at CEJ anchor */}
      <g
        transform={`translate(${slot.x.toFixed(1)}, ${cejY}) scale(${scaleFactor.toFixed(3)}, ${
          isUpper ? scaleFactor.toFixed(3) : (-scaleFactor).toFixed(3)
        })`}
        opacity={extractionOnly ? 0.42 : 1}
      >
        {/* Root layer: Titanium implant screw OR natural roots */}
        {hasImplant ? (
          <g>
            {/* Implant abutment collar */}
            <rect
              x={-8.5}
              y={-7}
              width={17}
              height={9}
              rx={2}
              fill={`url(#${idPrefix}-titanium)`}
              stroke="#334155"
              strokeWidth={1.1}
            />
            {/* Implant platform bevel */}
            <path
              d="M -10 -7 L 10 -7 L 8.2 -13 L -8.2 -13 Z"
              fill="#64748B"
              stroke="#1E293B"
              strokeWidth={1}
            />
            {/* Threaded titanium screw body */}
            <path
              d="M -8.2 -13 L 8.2 -13 L 6.2 -48 C 4.5 -54, -4.5 -54, -6.2 -48 Z"
              fill={`url(#${idPrefix}-titanium)`}
              stroke="#334155"
              strokeWidth={1.1}
              strokeLinejoin="round"
            />
            {/* Screw threads */}
            {[-18, -24, -30, -36, -42].map((ty, idx) => {
              const halfW = 8.4 - idx * 0.45;
              return (
                <path
                  key={ty}
                  d={`M ${(-halfW).toFixed(1)} ${ty} L ${halfW.toFixed(1)} ${(ty - 2.3).toFixed(1)}`}
                  stroke="#0F766E"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              );
            })}
            {/* Highlight gleam along screw */}
            <line
              x1={-3}
              y1={-15}
              x2={-2}
              y2={-46}
              stroke="rgba(255,255,255,0.55)"
              strokeWidth={1.4}
              strokeLinecap="round"
            />
          </g>
        ) : (
          <g>
            {geom.rootPaths.map((d, i) => (
              <path
                key={i}
                d={d}
                fill={`url(#${idPrefix}-root)`}
                stroke="#CBBBA5"
                strokeWidth={1.1}
                strokeLinejoin="round"
              />
            ))}
            {/* Endodontic Root Canal lines */}
            {hasRootCanal && (
              <g>
                {geom.canalPaths.map((d, i) => (
                  <path
                    key={i}
                    d={d}
                    fill="none"
                    stroke="#7C3AED"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                  />
                ))}
                {geom.canalPaths.map((d, i) => (
                  <path
                    key={`h-${i}`}
                    d={d}
                    fill="none"
                    stroke="#DDD6FE"
                    strokeWidth={0.8}
                    strokeLinecap="round"
                  />
                ))}
              </g>
            )}
          </g>
        )}

        {/* Crown silhouette */}
        <path
          d={geom.crownPath}
          fill={crownFill}
          stroke={crownStroke}
          strokeWidth={crownStrokeWidth}
          strokeDasharray={hasImplant && !hasRestorativeCrown ? '3.5 2.5' : undefined}
          strokeLinejoin="round"
        />

        {/* Restorative crown porcelain gloss */}
        {(hasZirconia || hasCrown || hasBridge || hasWhitening || !hasTreatment) && (
          <path
            d={geom.highlightPath}
            fill="none"
            stroke={hasTreatment ? 'rgba(255,255,255,0.72)' : 'rgba(255,255,255,0.9)'}
            strokeWidth={hasTreatment ? 2.4 : 1.6}
            strokeLinecap="round"
          />
        )}

        {/* Subtle gingival collar for ceramic crowns */}
        {hasRestorativeCrown && (
          <path
            d={`M ${-geom.crownWidth * 0.38} 2 Q 0 -1 ${geom.crownWidth * 0.38} 2`}
            fill="none"
            stroke="rgba(255,255,255,0.65)"
            strokeWidth={1.3}
          />
        )}

        {/* Molar occlusal fissures on natural teeth */}
        {geom.kind === 'molar' && !hasRestorativeCrown && !hasFilling && !hasVeneer && (
          <path
            d="M -7 21 Q 0 18 7 21 M 0 14 L 0 26"
            fill="none"
            stroke="#CBD5E1"
            strokeWidth={1}
            strokeLinecap="round"
          />
        )}

        {/* Veneer / Lamina labial facade highlight */}
        {hasVeneer && (
          <g>
            <path
              d={geom.veneerPath}
              fill="rgba(207, 250, 254, 0.55)"
              stroke="#0891B2"
              strokeWidth={1.9}
              strokeLinejoin="round"
            />
            <path
              d={geom.highlightPath}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={2}
              strokeLinecap="round"
            />
          </g>
        )}

        {/* Root canal pulp chamber dot inside crown */}
        {hasRootCanal && (
          <circle cx={0} cy={12} r={3.6} fill="#7C3AED" stroke="#EDE9FE" strokeWidth={1.1} />
        )}

        {/* Composite filling patch */}
        {hasFilling && (
          <g>
            <path
              d={geom.fillingPath}
              fill="#2563EB"
              stroke="#1E3A8A"
              strokeWidth={1.2}
              strokeLinejoin="round"
            />
            <circle cx={-2.5} cy={18} r={2} fill="#BFDBFE" opacity={0.85} />
          </g>
        )}

        {/* Implant healing cap dot when implant has no crown yet */}
        {hasImplant && !hasRestorativeCrown && (
          <rect
            x={-6}
            y={3}
            width={12}
            height={5}
            rx={2}
            fill="#0F766E"
            stroke="#CCFBF1"
            strokeWidth={0.9}
          />
        )}

        {/* Gingival cleaning wave */}
        {hasCleaning && (
          <path
            d={`M ${-geom.crownWidth * 0.45} 3 Q ${-geom.crownWidth * 0.22} -2 0 3 Q ${geom.crownWidth * 0.22} 8 ${geom.crownWidth * 0.45} 3`}
            fill="none"
            stroke="#059669"
            strokeWidth={2.8}
            strokeLinecap="round"
          />
        )}

        {/* Orthodontics bracket & wire */}
        {hasOrtho && (
          <g>
            <line
              x1={-geom.width * 0.48}
              y1={19}
              x2={geom.width * 0.48}
              y2={19}
              stroke="#4F46E5"
              strokeWidth={1.8}
            />
            <rect
              x={-5.5}
              y={13.5}
              width={11}
              height={11}
              rx={1.8}
              fill="#6366F1"
              stroke="#312E81"
              strokeWidth={1.1}
            />
            <line x1={0} y1={14.5} x2={0} y2={23.5} stroke="#E0E7FF" strokeWidth={1} />
          </g>
        )}

        {/* Prosthesis gingival saddle */}
        {hasProsthesis && (
          <path
            d={`M ${-geom.crownWidth * 0.5} -1 Q 0 -10 ${geom.crownWidth * 0.5} -1 L ${geom.crownWidth * 0.45} 5 Q 0 -1 ${-geom.crownWidth * 0.45} 5 Z`}
            fill="#F472B6"
            stroke="#BE185D"
            strokeWidth={1.1}
            opacity={0.9}
          />
        )}

        {/* Whitening sparkles */}
        {hasWhitening && (
          <g>
            <path
              d="M 11 9 L 12.2 12 L 15.2 13.2 L 12.2 14.4 L 11 17.4 L 9.8 14.4 L 6.8 13.2 L 9.8 12 Z"
              fill="#0EA5E9"
              stroke="#FFFFFF"
              strokeWidth={0.6}
            />
            <path
              d="M -10 21 L -9.2 23 L -7.2 23.8 L -9.2 24.6 L -10 26.6 L -10.8 24.6 L -12.8 23.8 L -10.8 23 Z"
              fill="#38BDF8"
            />
          </g>
        )}

        {/* Zirconia gleam star */}
        {hasZirconia && (
          <path
            d="M 10 10 L 11 12.4 L 13.4 13.4 L 11 14.4 L 10 16.8 L 9 14.4 L 6.6 13.4 L 9 12.4 Z"
            fill="#FFFFFF"
            opacity={0.92}
          />
        )}

        {/* Custom color emblem dot when no specialized icon applies */}
        {customAssignment &&
          !hasRestorativeCrown &&
          !hasImplant &&
          !hasExtraction &&
          !hasFilling &&
          !hasRootCanal &&
          !hasVeneer &&
          !hasWhitening &&
          !hasCleaning &&
          !hasOrtho &&
          !hasProsthesis && (
            <circle
              cx={0}
              cy={19}
              r={5}
              fill={customAssignment.color.hex}
              stroke="#FFFFFF"
              strokeWidth={1.4}
            />
          )}
      </g>

      {/* Extraction X Overlay (rendered at full opacity on top of dimmed tooth) */}
      {extractionOnly && (
        <g transform={`translate(${slot.x.toFixed(1)}, ${cejY})`}>
          <path
            d={
              isUpper
                ? 'M -16 -24 L 16 26 M 16 -24 L -16 26'
                : 'M -16 24 L 16 -26 M 16 24 L -16 -26'
            }
            stroke="#FFFFFF"
            strokeWidth={7.2}
            strokeLinecap="round"
            opacity={0.92}
          />
          <path
            d={
              isUpper
                ? 'M -16 -24 L 16 26 M 16 -24 L -16 26'
                : 'M -16 24 L 16 -26 M 16 24 L -16 -26'
            }
            stroke="#DC2626"
            strokeWidth={4.2}
            strokeLinecap="round"
          />
        </g>
      )}

      {/* Compact extraction badge when paired with Implant on the same tooth */}
      {hasExtraction && hasImplant && (
        <g transform={`translate(${(slot.x + slot.crownWidth * 0.42).toFixed(1)}, ${isUpper ? cejY - 38 : cejY + 38})`}>
          <circle r={8.5} fill="#DC2626" stroke="#FFFFFF" strokeWidth={1.6} />
          <path
            d="M -3.5 -3.5 L 3.5 3.5 M 3.5 -3.5 L -3.5 3.5"
            stroke="#FFFFFF"
            strokeWidth={2}
            strokeLinecap="round"
          />
        </g>
      )}

      {/* Outer micro-tag badge above upper roots / below lower roots */}
      {badge && (
        <g transform={`translate(${slot.x.toFixed(1)}, ${badgeY})`}>
          <rect
            x={badge.label.length > 4 ? -23 : -18}
            y={-9}
            width={badge.label.length > 4 ? 46 : 36}
            height={17}
            rx={6}
            fill={badge.bgColor}
            stroke={badge.borderColor}
            strokeWidth={1.2}
          />
          <text
            x={0}
            y={0}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={8.7}
            fontWeight={800}
            fill={badge.textColor}
            style={{ letterSpacing: '0.02em', pointerEvents: 'none' }}
          >
            {badge.label}
          </text>
        </g>
      )}

      {/* Completion check badge in readOnly mode */}
      {allCompleted && (
        <g transform={`translate(${(slot.x - slot.crownWidth * 0.42).toFixed(1)}, ${isUpper ? cejY + 30 : cejY - 30})`}>
          <circle r={7.5} fill="#059669" stroke="#FFFFFF" strokeWidth={1.5} />
          <path
            d="M -3.2 0 L -0.8 2.4 L 3.5 -2.4"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}

      {/* FDI Number Pill in center strip */}
      <g transform={`translate(${slot.x.toFixed(1)}, ${numY})`}>
        <rect
          x={-14}
          y={-11}
          width={28}
          height={22}
          rx={7}
          fill={
            isSelected
              ? '#2563EB'
              : hasTreatment
                ? badge?.bgColor || '#ECFDF5'
                : printMode
                  ? '#F8FAFC'
                  : '#FFFFFF'
          }
          stroke={
            isSelected
              ? '#1D4ED8'
              : hasTreatment
                ? badge?.color || '#059669'
                : '#CBD5E1'
          }
          strokeWidth={isSelected || hasTreatment ? 1.7 : 1}
        />
        <text
          x={0}
          y={0.5}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={11}
          fontWeight={800}
          fill={
            isSelected
              ? '#FFFFFF'
              : hasTreatment
                ? badge?.textColor || '#065F46'
                : '#334155'
          }
          style={{ pointerEvents: 'none' }}
        >
          {slot.toothNo}
        </text>
      </g>
    </g>
  );
};

export type TreatmentDentalChartProps = {
  items: ChartPlanItem[];
  services?: CatalogServiceOption[];
  readOnly?: boolean;
  printMode?: boolean;
  onAddServiceForTooth?: (toothNo: string, service: CatalogServiceOption) => void;
  onAddServiceForTeeth?: (toothNos: string[], service: CatalogServiceOption) => void;
  onAddCustomForTooth?: (toothNo: string, treatment: string, price: string) => void;
  onAddCustomForTeeth?: (
    toothNos: string[],
    treatment: string,
    price: string,
    visualType?: TreatmentVisualType
  ) => void;
  onRemoveItem?: (itemIndex: number) => void;
  onRemoveItemFromTooth?: (itemIndex: number, toothNo: string) => void;
  onToggleFavorite?: (service: CatalogServiceOption) => void;
  highlightedTooth?: string | null;
  onToothHover?: (toothNo: string | null) => void;
};

export const TreatmentDentalChart: React.FC<TreatmentDentalChartProps> = ({
  items,
  services = [],
  readOnly = false,
  printMode = false,
  onAddServiceForTooth,
  onAddServiceForTeeth,
  onAddCustomForTooth,
  onAddCustomForTeeth,
  onRemoveItem,
  onRemoveItemFromTooth,
  onToggleFavorite,
  highlightedTooth = null,
  onToothHover,
}) => {
  const rawId = useId();
  const idPrefix = useMemo(() => rawId.replace(/[^a-zA-Z0-9_-]/g, ''), [rawId]);

  const [selectedTeeth, setSelectedTeeth] = useState<string[]>([]);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [activeBrushId, setActiveBrushId] = useState<string | null>(null);
  const [hoveredTooth, setHoveredTooth] = useState<string | null>(null);

  const [serviceQuery, setServiceQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [showFavoritesEditor, setShowFavoritesEditor] = useState(false);
  const [favEditorQuery, setFavEditorQuery] = useState('');
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');

  const [showCustom, setShowCustom] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const [customVisualType, setCustomVisualType] = useState<TreatmentVisualType>('custom');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const summary = useMemo(() => buildTreatmentColorSummary(items), [items]);

  const serviceVisual = (s: CatalogServiceOption): TreatmentVisualType =>
    detectTreatmentVisualType(`${s.category || ''} ${s.name || ''}`, s.visualType || null);

  const explicitFavorites = useMemo(
    () => services.filter((s) => s.isFavorite),
    [services]
  );

  // If clinic hasn't starred any favorites yet, suggest smart core treatments automatically
  const suggestedFavorites = useMemo(() => {
    if (explicitFavorites.length > 0 || services.length === 0) return [];
    const picked: CatalogServiceOption[] = [];
    const usedIds = new Set<string>();
    for (const vType of SUGGESTED_VISUAL_ORDER) {
      const match = services.find((s) => !usedIds.has(s.id) && serviceVisual(s) === vType);
      if (match) {
        picked.push(match);
        usedIds.add(match.id);
      }
      if (picked.length >= 8) break;
    }
    return picked;
  }, [explicitFavorites.length, services]);

  const displayFavorites = explicitFavorites.length > 0 ? explicitFavorites : suggestedFavorites;
  const usingSuggestedFavorites = explicitFavorites.length === 0 && suggestedFavorites.length > 0;

  const activeBrushService = useMemo(
    () => (activeBrushId ? services.find((s) => s.id === activeBrushId) || null : null),
    [activeBrushId, services]
  );

  const categories = useMemo(
    () => Array.from(new Set(services.map((s) => s.category).filter(Boolean))).sort(),
    [services]
  );

  const filteredServices = useMemo(() => {
    const q = serviceQuery.trim().toLowerCase();
    return services.filter((s) => {
      if (selectedCategory && s.category !== selectedCategory) return false;
      if (!q) return true;
      return `${s.category || ''} ${s.name || ''} ${s.code || ''} ${s.price ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [services, serviceQuery, selectedCategory]);

  const globalFilteredServices = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase();
    if (!q) return services.slice(0, 30);
    return services.filter((s) =>
      `${s.category || ''} ${s.name || ''} ${s.code || ''} ${s.price ?? ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [services, globalSearchQuery]);

  const favEditorServices = useMemo(() => {
    const q = favEditorQuery.trim().toLowerCase();
    return services.filter((s) => {
      if (!q) return true;
      return `${s.category || ''} ${s.name || ''} ${s.code || ''}`.toLowerCase().includes(q);
    });
  }, [services, favEditorQuery]);

  useEffect(() => {
    if (selectedTeeth.length > 0 && !activeBrushService && !readOnly) {
      const timer = setTimeout(() => searchInputRef.current?.focus(), 40);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [selectedTeeth.length, activeBrushService, readOnly]);

  const applyServiceToTeeth = (toothNos: string[], service: CatalogServiceOption) => {
    if (toothNos.length === 0) return;
    if (onAddServiceForTeeth) {
      onAddServiceForTeeth(toothNos, service);
    } else if (onAddServiceForTooth) {
      toothNos.forEach((t) => onAddServiceForTooth(t, service));
    }
  };

  const applyCustomToTeeth = (
    toothNos: string[],
    treatment: string,
    price: string,
    visualType: TreatmentVisualType
  ) => {
    if (toothNos.length === 0) return;
    if (onAddCustomForTeeth) {
      onAddCustomForTeeth(toothNos, treatment, price, visualType);
    } else if (onAddCustomForTooth) {
      toothNos.forEach((t) => onAddCustomForTooth(t, treatment, price));
    }
  };

  const removeAssignmentFromTooth = (itemIndex: number, toothNo: string) => {
    if (onRemoveItemFromTooth) {
      onRemoveItemFromTooth(itemIndex, toothNo);
    } else if (onRemoveItem) {
      onRemoveItem(itemIndex);
    }
  };

  const handleToothClick = (toothNo: string, event: React.MouseEvent) => {
    if (readOnly) return;

    // Brush Mode: 1-click toggle this service onto the clicked tooth
    if (activeBrushService) {
      const existing = (summary.teethMap.get(toothNo) || []).find(
        (a) =>
          (a.serviceId && a.serviceId === activeBrushService.id) ||
          a.treatment.trim().toLowerCase() ===
            `${activeBrushService.category} - ${activeBrushService.name}`.trim().toLowerCase()
      );
      if (existing && (onRemoveItemFromTooth || onRemoveItem)) {
        removeAssignmentFromTooth(existing.itemIndex, toothNo);
      } else {
        applyServiceToTeeth([toothNo], activeBrushService);
      }
      return;
    }

    // Multi-select via toggle button OR Shift/Ctrl/Meta click
    if (multiSelectMode || event.shiftKey || event.ctrlKey || event.metaKey) {
      setSelectedTeeth((prev) =>
        prev.includes(toothNo) ? prev.filter((t) => t !== toothNo) : [...prev, toothNo]
      );
      return;
    }

    // Single selection mode
    setSelectedTeeth((prev) => (prev.length === 1 && prev[0] === toothNo ? [] : [toothNo]));
  };

  const handleHover = (toothNo: string | null) => {
    setHoveredTooth(toothNo);
    onToothHover?.(toothNo);
  };

  const handleActivateBrush = (service: CatalogServiceOption) => {
    setActiveBrushId((prev) => (prev === service.id ? null : service.id));
    setShowGlobalSearch(false);
    setSelectedTeeth([]);
  };

  const submitCustom = () => {
    if (selectedTeeth.length === 0 || !customName.trim() || customPrice === '') return;
    applyCustomToTeeth(selectedTeeth, customName.trim(), customPrice, customVisualType);
    setCustomName('');
    setCustomPrice('');
    setShowCustom(false);
  };

  // Bridge connectors between adjacent teeth that both have bridge assignments
  const renderBridgeConnectors = (slots: ArchSlot[], isUpper: boolean) => {
    const cejY = isUpper ? UPPER_CEJ_Y : LOWER_CEJ_Y;
    const barY = isUpper ? cejY + 18 : cejY - 18;
    const connectors: React.ReactNode[] = [];
    for (let i = 0; i < slots.length - 1; i += 1) {
      const a = slots[i];
      const b = slots[i + 1];
      const aHasBridge = (summary.teethMap.get(a.toothNo) || []).some((x) => x.visualType === 'bridge');
      const bHasBridge = (summary.teethMap.get(b.toothNo) || []).some((x) => x.visualType === 'bridge');
      if (aHasBridge && bHasBridge) {
        connectors.push(
          <g key={`bridge-${a.toothNo}-${b.toothNo}`}>
            <rect
              x={a.x}
              y={barY - 5.5}
              width={b.x - a.x}
              height={11}
              rx={3}
              fill="#FDBA74"
              stroke="#C2410C"
              strokeWidth={1.3}
            />
            <line
              x1={a.x + 6}
              y1={barY - 2}
              x2={b.x - 6}
              y2={barY - 2}
              stroke="#FFEDD5"
              strokeWidth={1.4}
              strokeLinecap="round"
            />
          </g>
        );
      }
    }
    return connectors;
  };

  const activeInfoTooth = hoveredTooth || highlightedTooth || (selectedTeeth.length === 1 ? selectedTeeth[0] : null);
  const activeInfoAssignments = activeInfoTooth ? summary.teethMap.get(activeInfoTooth) || [] : [];

  const selectedTeethSorted = useMemo(
    () => [...selectedTeeth].sort((a, b) => Number(a) - Number(b)),
    [selectedTeeth]
  );

  // Assignments across currently selected teeth for inline chip display
  const selectedAssignments = useMemo(() => {
    const rows: Array<{ toothNo: string; assignment: ToothAssignment }> = [];
    selectedTeethSorted.forEach((toothNo) => {
      (summary.teethMap.get(toothNo) || []).forEach((assignment) => {
        rows.push({ toothNo, assignment });
      });
    });
    return rows;
  }, [selectedTeethSorted, summary.teethMap]);

  return (
    <div className={printMode ? 'space-y-2' : 'space-y-3'}>
      {/* Favorites Quick-Select Palette (Interactive Editor Only) */}
      {!readOnly && !printMode && (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-amber-100 text-amber-600 text-sm">
                ★
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-800">
                  {usingSuggestedFavorites
                    ? 'Hızlı Hizmetler (Önerilen)'
                    : 'Favori Hizmetler'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {usingSuggestedFavorites
                    ? 'Sık kullanılan hizmetlerinizi ★ ile sabitleyerek bu çubuğu kişiselleştirebilirsiniz.'
                    : 'Bir hizmeti seçip dişlere tıklayarak tek tıkla uygulayabilirsiniz.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setShowGlobalSearch((prev) => !prev);
                  setShowFavoritesEditor(false);
                }}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  showGlobalSearch
                    ? 'border-blue-500 bg-blue-50 text-blue-700'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                🔍 Hizmet Ara
              </button>
              {onToggleFavorite && (
                <button
                  type="button"
                  onClick={() => {
                    setShowFavoritesEditor((prev) => !prev);
                    setShowGlobalSearch(false);
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                    showFavoritesEditor
                      ? 'border-amber-500 bg-amber-50 text-amber-800'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  ★ Favorileri Düzenle
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveBrushId(null);
                  setMultiSelectMode((prev) => !prev);
                }}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  multiSelectMode
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {multiSelectMode ? '✓ Çoklu Diş Açık' : 'Çoklu Diş Seç'}
              </button>
            </div>
          </div>

          {/* Quick visual pills */}
          {displayFavorites.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {displayFavorites.map((service) => {
                const vType = serviceVisual(service);
                const meta = VISUAL_TYPE_META[vType];
                const isActive = activeBrushId === service.id;
                return (
                  <button
                    key={service.id}
                    type="button"
                    onClick={() => handleActivateBrush(service)}
                    className={`group flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition ${
                      isActive
                        ? 'border-blue-600 bg-blue-600 text-white shadow-md ring-2 ring-blue-200'
                        : 'bg-slate-50/70 hover:bg-white hover:shadow-sm'
                    }`}
                    style={
                      isActive
                        ? undefined
                        : {
                            borderColor: meta.border,
                          }
                    }
                    title={`${service.category} - ${service.name} (${money(service.price)})`}
                  >
                    <span
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        isActive ? 'bg-white' : 'bg-white border border-slate-200/80'
                      }`}
                    >
                      <VisualTreatmentMiniIcon visualType={vType} size={24} />
                    </span>
                    <div className="min-w-0 leading-tight pr-1">
                      <p
                        className={`text-xs font-bold truncate max-w-[140px] ${
                          isActive ? 'text-white' : 'text-slate-800'
                        }`}
                      >
                        {service.name}
                      </p>
                      <p
                        className={`text-[10px] font-semibold ${
                          isActive ? 'text-blue-100' : 'text-slate-500'
                        }`}
                      >
                        {money(service.price)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-400">
              Henüz katalogda aktif hizmet bulunmuyor.
            </p>
          )}

          {/* Active Brush Mode Bar */}
          {activeBrushService && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
              <div className="flex items-center gap-2 text-xs text-blue-900">
                <VisualTreatmentMiniIcon visualType={serviceVisual(activeBrushService)} size={20} />
                <span>
                  <strong>Hızlı Uygulama Aktif:</strong> {activeBrushService.name} ({money(activeBrushService.price)}) —{' '}
                  <span className="text-blue-700">Eklemek veya kaldırmak için dişlere tıklayın.</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyServiceToTeeth(UPPER_ANTERIOR_6, activeBrushService)}
                  className="rounded-md border border-blue-300 bg-white px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                >
                  Üst Ön 6
                </button>
                <button
                  type="button"
                  onClick={() => applyServiceToTeeth(LOWER_ANTERIOR_6, activeBrushService)}
                  className="rounded-md border border-blue-300 bg-white px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                >
                  Alt Ön 6
                </button>
                <button
                  type="button"
                  onClick={() => applyServiceToTeeth(UPPER_TEETH, activeBrushService)}
                  className="rounded-md border border-blue-300 bg-white px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                >
                  Üst Çene
                </button>
                <button
                  type="button"
                  onClick={() => applyServiceToTeeth(LOWER_TEETH, activeBrushService)}
                  className="rounded-md border border-blue-300 bg-white px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                >
                  Alt Çene
                </button>
                <button
                  type="button"
                  onClick={() => setActiveBrushId(null)}
                  className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700"
                >
                  Fırçayı Kapat
                </button>
              </div>
            </div>
          )}

          {/* Global Service Search Dropdown (any non-favorite service as brush) */}
          {showGlobalSearch && (
            <div className="rounded-lg border border-blue-200 bg-slate-50/70 p-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  value={globalSearchQuery}
                  onChange={(e) => setGlobalSearchQuery(e.target.value)}
                  placeholder="Tüm hizmetlerde ara (ad, kategori, kod, fiyat) — fırça olarak kullanmak için tıklayın..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    setShowGlobalSearch(false);
                    setGlobalSearchQuery('');
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Kapat
                </button>
              </div>
              <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                {globalFilteredServices.length === 0 ? (
                  <p className="px-3 py-4 text-center text-xs text-slate-400">
                    Aramaya uygun hizmet bulunamadı.
                  </p>
                ) : (
                  globalFilteredServices.map((service) => {
                    const vType = serviceVisual(service);
                    return (
                      <div
                        key={service.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-blue-50/70"
                      >
                        <button
                          type="button"
                          onClick={() => handleActivateBrush(service)}
                          className="flex flex-1 items-center gap-2.5 text-left min-w-0"
                        >
                          <VisualTreatmentMiniIcon visualType={vType} size={22} />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-800">
                              {service.category} - {service.name}
                            </p>
                            {service.code && (
                              <p className="text-[10px] font-mono text-slate-400">{service.code}</p>
                            )}
                          </div>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-bold text-slate-700">
                            {money(service.price)}
                          </span>
                          {onToggleFavorite && (
                            <button
                              type="button"
                              onClick={() => onToggleFavorite(service)}
                              className={`text-base leading-none px-1 ${
                                service.isFavorite
                                  ? 'text-amber-500 hover:text-amber-600'
                                  : 'text-slate-300 hover:text-amber-400'
                              }`}
                              title={
                                service.isFavorite
                                  ? 'Favorilerden çıkar'
                                  : 'Favorilere ekle'
                              }
                            >
                              {service.isFavorite ? '★' : '☆'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Inline Favorites Editor */}
          {showFavoritesEditor && onToggleFavorite && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  value={favEditorQuery}
                  onChange={(e) => setFavEditorQuery(e.target.value)}
                  placeholder="Favorilere eklemek/çıkarmak için hizmet ara..."
                  className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    setShowFavoritesEditor(false);
                    setFavEditorQuery('');
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Tamam
                </button>
              </div>
              <div className="max-h-52 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 rounded-lg border border-amber-200 bg-white p-2">
                {favEditorServices.map((service) => {
                  const vType = serviceVisual(service);
                  return (
                    <button
                      key={service.id}
                      type="button"
                      onClick={() => onToggleFavorite(service)}
                      className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition ${
                        service.isFavorite
                          ? 'border-amber-400 bg-amber-50 text-amber-900 font-semibold'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`text-sm leading-none ${
                          service.isFavorite ? 'text-amber-500' : 'text-slate-300'
                        }`}
                      >
                        {service.isFavorite ? '★' : '☆'}
                      </span>
                      <VisualTreatmentMiniIcon visualType={vType} size={18} />
                      <span className="truncate flex-1">{service.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Horizontal Anatomical Odontogram Card */}
      <div
        className={`rounded-2xl border border-slate-200 bg-gradient-to-b from-slate-50/70 via-white to-slate-50/70 ${
          printMode ? 'p-2' : 'p-3 sm:p-4 shadow-sm'
        }`}
      >
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 px-1">
          <div className="flex items-center gap-2">
            <span className="rounded bg-slate-100 px-2 py-0.5 font-bold text-slate-700">
              SAĞ (18-11 / 48-41)
            </span>
          </div>
          <span className="text-xs font-extrabold tracking-widest text-slate-700 uppercase">
            Diş Şeması (FDI Odontogram)
          </span>
          <div className="flex items-center gap-2">
            {summary.teethMap.size > 0 && (
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                {summary.teethMap.size} diş planlandı
              </span>
            )}
            <span className="rounded bg-slate-100 px-2 py-0.5 font-bold text-slate-700">
              SOL (21-28 / 31-38)
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <svg
            viewBox={`0 0 ${VIEWBOX_WIDTH} 410`}
            className={`mx-auto block h-auto w-full select-none ${
              printMode ? 'min-w-0' : 'min-w-[740px]'
            }`}
          >
            <defs>
              {/* Natural pearlescent tooth enamel */}
              <linearGradient id={`${idPrefix}-enamel`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="65%" stopColor="#F8FAFC" />
                <stop offset="100%" stopColor="#E2E8F0" />
              </linearGradient>

              {/* Warm ivory natural root */}
              <linearGradient id={`${idPrefix}-root`} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#EFE3CE" />
                <stop offset="45%" stopColor="#FAF3E6" />
                <stop offset="100%" stopColor="#E6D5BA" />
              </linearGradient>

              {/* Titanium screw gradient */}
              <linearGradient id={`${idPrefix}-titanium`} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#64748B" />
                <stop offset="35%" stopColor="#CBD5E1" />
                <stop offset="65%" stopColor="#94A3B8" />
                <stop offset="100%" stopColor="#475569" />
              </linearGradient>

              {/* Zirconia luminous ceramic crown */}
              <linearGradient id={`${idPrefix}-zirconia`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#E0F2FE" />
                <stop offset="40%" stopColor="#7DD3FC" />
                <stop offset="100%" stopColor="#0284C7" />
              </linearGradient>

              {/* Gold-amber crown */}
              <linearGradient id={`${idPrefix}-crown`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FEF3C7" />
                <stop offset="45%" stopColor="#FBBF24" />
                <stop offset="100%" stopColor="#D97706" />
              </linearGradient>

              {/* Bridge ceramic */}
              <linearGradient id={`${idPrefix}-bridge`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FFEDD5" />
                <stop offset="45%" stopColor="#FB923C" />
                <stop offset="100%" stopColor="#EA580C" />
              </linearGradient>

              {/* Veneer / Lamina porcelain */}
              <linearGradient id={`${idPrefix}-veneer`} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="50%" stopColor="#ECFEFF" />
                <stop offset="100%" stopColor="#A5F3FC" />
              </linearGradient>

              {/* Whitening glow */}
              <linearGradient id={`${idPrefix}-whitening`} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="100%" stopColor="#E0F2FE" />
              </linearGradient>

              {/* Soft gingival bands */}
              <linearGradient id={`${idPrefix}-gum-upper`} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFF1F2" stopOpacity="0.3" />
                <stop offset="100%" stopColor="#FFE4E6" stopOpacity="0.85" />
              </linearGradient>
              <linearGradient id={`${idPrefix}-gum-lower`} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFE4E6" stopOpacity="0.85" />
                <stop offset="100%" stopColor="#FFF1F2" stopOpacity="0.3" />
              </linearGradient>
            </defs>

            {/* Upper gingival band */}
            <rect
              x={54}
              y={42}
              width={VIEWBOX_WIDTH - 108}
              height={74}
              rx={32}
              fill={`url(#${idPrefix}-gum-upper)`}
            />

            {/* Lower gingival band */}
            <rect
              x={54}
              y={294}
              width={VIEWBOX_WIDTH - 108}
              height={74}
              rx={32}
              fill={`url(#${idPrefix}-gum-lower)`}
            />

            {/* Arch labels on left margin */}
            <text
              x={26}
              y={96}
              textAnchor="middle"
              fontSize={10}
              fontWeight={800}
              fill="#94A3B8"
              transform="rotate(-90 26 96)"
              letterSpacing={1.4}
            >
              ÜST
            </text>
            <text
              x={26}
              y={316}
              textAnchor="middle"
              fontSize={10}
              fontWeight={800}
              fill="#94A3B8"
              transform="rotate(-90 26 316)"
              letterSpacing={1.4}
            >
              ALT
            </text>

            {/* Central horizontal occlusal divider */}
            <line
              x1={48}
              y1={MIDLINE_Y}
              x2={VIEWBOX_WIDTH - 48}
              y2={MIDLINE_Y}
              stroke="#CBD5E1"
              strokeWidth={1.3}
              strokeDasharray="6 4"
            />

            {/* Vertical midline divider (between 11|21 and 41|31) */}
            <line
              x1={MIDLINE_X}
              y1={16}
              x2={MIDLINE_X}
              y2={394}
              stroke="#94A3B8"
              strokeWidth={1.2}
              strokeDasharray="4 4"
            />

            {/* Bridge prosthetic connectors behind/across crowns */}
            {renderBridgeConnectors(UPPER_SLOTS, true)}
            {renderBridgeConnectors(LOWER_SLOTS, false)}

            {/* Upper arch teeth (18-11 | 21-28) */}
            {UPPER_SLOTS.map((slot) => {
              const assignments = summary.teethMap.get(slot.toothNo) || [];
              const brushOnTooth = Boolean(
                activeBrushService &&
                  assignments.some(
                    (a) =>
                      (a.serviceId && a.serviceId === activeBrushService.id) ||
                      a.treatment.trim().toLowerCase() ===
                        `${activeBrushService.category} - ${activeBrushService.name}`.trim().toLowerCase()
                  )
              );
              return (
                <ToothGraphic
                  key={slot.toothNo}
                  slot={slot}
                  assignments={assignments}
                  isSelected={!readOnly && selectedTeeth.includes(slot.toothNo)}
                  isHighlighted={highlightedTooth === slot.toothNo || hoveredTooth === slot.toothNo}
                  readOnly={readOnly}
                  printMode={printMode}
                  hasBrush={Boolean(activeBrushService)}
                  brushAlreadyOnTooth={brushOnTooth}
                  idPrefix={idPrefix}
                  onClickTooth={handleToothClick}
                  onHover={handleHover}
                />
              );
            })}

            {/* Lower arch teeth (48-41 | 31-38) */}
            {LOWER_SLOTS.map((slot) => {
              const assignments = summary.teethMap.get(slot.toothNo) || [];
              const brushOnTooth = Boolean(
                activeBrushService &&
                  assignments.some(
                    (a) =>
                      (a.serviceId && a.serviceId === activeBrushService.id) ||
                      a.treatment.trim().toLowerCase() ===
                        `${activeBrushService.category} - ${activeBrushService.name}`.trim().toLowerCase()
                  )
              );
              return (
                <ToothGraphic
                  key={slot.toothNo}
                  slot={slot}
                  assignments={assignments}
                  isSelected={!readOnly && selectedTeeth.includes(slot.toothNo)}
                  isHighlighted={highlightedTooth === slot.toothNo || hoveredTooth === slot.toothNo}
                  readOnly={readOnly}
                  printMode={printMode}
                  hasBrush={Boolean(activeBrushService)}
                  brushAlreadyOnTooth={brushOnTooth}
                  idPrefix={idPrefix}
                  onClickTooth={handleToothClick}
                  onHover={handleHover}
                />
              );
            })}
          </svg>
        </div>

        {/* Live hover info bar (hidden in printMode) */}
        {!printMode && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-xs">
            {activeInfoTooth ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-slate-900 px-1.5 font-mono text-[11px] font-bold text-white">
                  {activeInfoTooth}
                </span>
                <span className="font-semibold text-slate-800">
                  {TOOTH_NAMES_TR[activeInfoTooth] || `Diş ${activeInfoTooth}`}
                </span>
                {activeInfoAssignments.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeInfoAssignments.map((a, idx) => (
                      <span
                        key={`${a.itemIndex}-${idx}`}
                        className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: a.color.light,
                          borderColor: a.color.border,
                          color: a.color.text,
                        }}
                      >
                        <VisualTreatmentMiniIcon visualType={a.visualType} size={14} accentColor={a.color.hex} />
                        {a.treatment}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-slate-400">
                    {readOnly
                      ? 'Bu dişte planlanan işlem yok'
                      : activeBrushService
                        ? `Tıklayarak "${activeBrushService.name}" ekleyin`
                        : 'İşlem eklemek için tıklayın'}
                  </span>
                )}
              </div>
            ) : (
              <span className="text-slate-500">
                {readOnly
                  ? 'Detay görmek için herhangi bir dişin üzerine gelin.'
                  : activeBrushService
                    ? `Fırça modu: "${activeBrushService.name}" uygulamak için dişlere tıklayın.`
                    : 'İşlem atamak için bir dişe tıklayın veya yukarıdan bir favori hizmet seçin.'}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Inline Multi-Tooth / Single-Tooth Service Picker Panel */}
      {!readOnly && !activeBrushService && selectedTeethSorted.length > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1">
                {selectedTeethSorted.map((t) => (
                  <span
                    key={t}
                    className="inline-flex h-7 min-w-[32px] items-center justify-center rounded-lg bg-blue-600 px-2 text-xs font-extrabold text-white"
                  >
                    {t}
                  </span>
                ))}
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900">
                  {selectedTeethSorted.length === 1
                    ? `${TOOTH_NAMES_TR[selectedTeethSorted[0]] || `Diş ${selectedTeethSorted[0]}`} — Hizmet Seç`
                    : `${selectedTeethSorted.length} Seçili Diş — Toplu Hizmet Ata`}
                </p>
                <p className="text-[11px] text-slate-500">
                  Shift+tık veya &quot;Çoklu Diş Seç&quot; ile birden fazla dişe aynı anda hizmet ekleyebilirsiniz.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedTeeth([])}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Seçimi Kapat
            </button>
          </div>

          {/* Currently assigned items on selected teeth */}
          {selectedAssignments.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-600">Seçili dişteki mevcut işlemler:</p>
              <div className="flex flex-wrap gap-1.5">
                {selectedAssignments.map(({ toothNo, assignment }, idx) => (
                  <span
                    key={`${toothNo}-${assignment.itemIndex}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold"
                    style={{
                      backgroundColor: assignment.color.light,
                      borderColor: assignment.color.border,
                      color: assignment.color.text,
                    }}
                  >
                    <VisualTreatmentMiniIcon
                      visualType={assignment.visualType}
                      size={16}
                      accentColor={assignment.color.hex}
                    />
                    {selectedTeethSorted.length > 1 && (
                      <span className="font-mono text-[10px] opacity-80">#{toothNo}</span>
                    )}
                    {assignment.treatment} ({money(assignment.price * assignment.quantity)})
                    {(onRemoveItemFromTooth || onRemoveItem) && (
                      <button
                        type="button"
                        onClick={() => removeAssignmentFromTooth(assignment.itemIndex, toothNo)}
                        className="ml-0.5 rounded-full px-1 font-bold hover:bg-black/10"
                        title="Bu hizmet atamasını kaldır"
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* 1-Click Favorite Chips inside selection panel */}
          {displayFavorites.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Hızlı Favori Ekle
              </p>
              <div className="flex flex-wrap gap-1.5">
                {displayFavorites.map((service) => {
                  const vType = serviceVisual(service);
                  const meta = VISUAL_TYPE_META[vType];
                  return (
                    <button
                      key={`sel-fav-${service.id}`}
                      type="button"
                      onClick={() => applyServiceToTeeth(selectedTeethSorted, service)}
                      className="inline-flex items-center gap-1.5 rounded-lg border bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-blue-50 transition"
                      style={{ borderColor: meta.border }}
                    >
                      <VisualTreatmentMiniIcon visualType={vType} size={18} />
                      <span>{service.name}</span>
                      <span className="text-[11px] font-normal text-slate-500">
                        {money(service.price)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Search & Category Filter across ALL services */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
              <input
                ref={searchInputRef}
                value={serviceQuery}
                onChange={(e) => setServiceQuery(e.target.value)}
                placeholder={`Diğer hizmetlerde ara (ad, kategori, kod, fiyat)...`}
                className="w-full text-sm outline-none placeholder:text-slate-400"
              />
              {serviceQuery && (
                <button
                  type="button"
                  onClick={() => setServiceQuery('')}
                  className="text-xs text-slate-400 hover:text-slate-600"
                >
                  Temizle
                </button>
              )}
            </div>

            {categories.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto border-b border-slate-100 bg-slate-50 px-2.5 py-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedCategory('')}
                  className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                    selectedCategory === ''
                      ? 'bg-slate-800 text-white'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Tümü ({services.length})
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat === selectedCategory ? '' : cat)}
                    className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                      selectedCategory === cat
                        ? 'bg-blue-600 text-white'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
              {filteredServices.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400">
                  Aramaya uygun katalog hizmeti bulunamadı.
                </div>
              ) : (
                filteredServices.map((service) => {
                  const vType = serviceVisual(service);
                  return (
                    <div
                      key={service.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-blue-50 transition"
                    >
                      <button
                        type="button"
                        onClick={() => applyServiceToTeeth(selectedTeethSorted, service)}
                        className="flex flex-1 items-center gap-2.5 text-left min-w-0"
                      >
                        <VisualTreatmentMiniIcon visualType={vType} size={22} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-800">
                            {service.category} - {service.name}
                          </p>
                          {service.code && (
                            <p className="text-[11px] text-slate-400 font-mono">{service.code}</p>
                          )}
                        </div>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-semibold text-slate-700">
                          {money(service.price)}
                        </span>
                        {onToggleFavorite && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(service);
                            }}
                            className={`text-base leading-none px-1 ${
                              service.isFavorite
                                ? 'text-amber-500 hover:text-amber-600'
                                : 'text-slate-300 hover:text-amber-400'
                            }`}
                            title={
                              service.isFavorite ? 'Favorilerden çıkar' : 'Favorilere ekle'
                            }
                          >
                            {service.isFavorite ? '★' : '☆'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Custom non-catalog item form with Visual Type Picker */}
          {(onAddCustomForTeeth || onAddCustomForTooth) && (
            <div>
              {!showCustom ? (
                <button
                  type="button"
                  onClick={() => setShowCustom(true)}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  + Katalog dışı özel işlem ekle
                </button>
              ) : (
                <div className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                    <div className="sm:col-span-5">
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        İşlem Adı
                      </label>
                      <input
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder="örn. Özel Zirkon Köprü"
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Görsel Tipi
                      </label>
                      <select
                        value={customVisualType}
                        onChange={(e) =>
                          setCustomVisualType(e.target.value as TreatmentVisualType)
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-blue-500"
                      >
                        {VISUAL_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.type} value={opt.type}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Fiyat (TL)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={customPrice}
                        onChange={(e) => setCustomPrice(e.target.value)}
                        placeholder="0"
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="sm:col-span-2 flex gap-1.5">
                      <button
                        type="button"
                        onClick={submitCustom}
                        disabled={!customName.trim() || customPrice === ''}
                        className="flex-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        Ekle
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowCustom(false)}
                        className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        İptal
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Visual Legend Bar */}
      {summary.legend.length > 0 && (
        <div
          className={`rounded-xl border border-slate-200 bg-slate-50/70 ${
            printMode ? 'p-2.5' : 'p-3'
          }`}
        >
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Plan Özeti &amp; Görsel Gösterge
          </p>
          <div className="flex flex-wrap gap-2">
            {summary.legend.map((entry) => (
              <div
                key={entry.key}
                className="inline-flex items-center gap-2 rounded-lg border bg-white px-2.5 py-1.5 text-xs shadow-sm"
                style={{ borderColor: entry.color.border }}
              >
                <VisualTreatmentMiniIcon
                  visualType={entry.visualType}
                  size={20}
                  accentColor={entry.color.hex}
                />
                <div className="leading-tight">
                  <span className="font-semibold text-slate-800">{entry.treatment}</span>
                  <span className="ml-1.5 text-slate-500">
                    {entry.teeth.length > 0 ? `Diş: ${entry.teeth.join(', ')}` : 'Genel'}
                  </span>
                  <span className="ml-1.5 font-semibold text-slate-700">
                    · {entry.count} adet · {money(entry.totalPrice)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default TreatmentDentalChart;
